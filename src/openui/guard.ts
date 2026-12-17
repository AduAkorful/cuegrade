import {
  createParser,
  isElementNode,
  type ElementNode,
  type LibraryJSONSchema,
  type ParseResult,
} from "@openuidev/lang-core";
import { LIMITS, assertionId, type Assertion, type TrackNo } from "@/domain/schemas";
import type { GenContext } from "./context";

export interface PanelInfo {
  title: string;
  about: string | null;
}
export interface GuardResult {
  ok: boolean;
  problems: string[];
  requirements: Assertion[];
  components: string[];
  statements: number;
  reply: string | null;
  panel: PanelInfo | null;
  question: { prompt: string; options: string[] } | null;
}
export const ROOT = "Stage";
const MAX_DEPTH = 6,
  MAX_TEXT = 240;
/** Only measurements may say these things, so generated words can't. */
const CLAIM =
  /\b(passed|verified|proven|guaranteed|confirmed|(is|are|it's|that's|now|been) (fixed|safe|private|working)|i(?:'ve| have)? (?:just )?(changed|fixed|muted|unmuted|turned|set|recorded|checked|tested))\b/i;

/** Syntax validity comes from the official parser; this checks meaning: known IDs, sane size, no contradictions, nothing that implies evidence we don't have. */
export function guard(
  program: string,
  schema: LibraryJSONSchema,
  ctx: GenContext,
  /** Sources the request names. Given for AI answers, which may not put any other kept-out source on the recording. */
  asked?: ReadonlySet<string>,
): GuardResult {
  let parsed: ParseResult | null = null;
  try {
    parsed = createParser(schema, ROOT).parse(program);
  } catch {
    /* reported below */
  }
  const problems: string[] = [],
    add = (p: string) => {
      if (problems.length < 12 && !problems.includes(p)) problems.push(p.slice(0, 300));
    };
  const out: GuardResult = {
    ok: false,
    problems,
    requirements: [],
    components: [],
    statements: parsed?.meta.statementCount ?? 0,
    reply: null,
    panel: null,
    question: null,
  };
  if (!parsed?.root) {
    add(`The program has no ${ROOT} root.`);
    return out;
  }
  if (parsed.root.typeName !== ROOT) add(`The root must be ${ROOT}.`);
  if (parsed.meta.incomplete) add("The program is cut off before it ends.");
  for (const u of parsed.meta.unresolved) add(`"${u}" is used but never defined.`);
  for (const e of parsed.meta.errors)
    if (e.severity !== "warning") add(`${e.component}${e.path}: ${e.message}`);
  if (parsed.queryStatements.length || parsed.mutationStatements.length)
    add("Query and Mutation aren't available.");
  const ids = new Map(ctx.sources.map((s) => [s.id, s])),
    seen = new Map<string, string>();
  // Private means kept out of the full mix and wanted nowhere. Being kept off another person's own track isn't that.
  const keptOut = (id: string) => {
    const r = ctx.requirements.filter((x) => x.sourceId === id);
    return (
      r.some((x) => x.track === ctx.mixTrack && x.expectation === "absent") &&
      r.every((x) => x.expectation === "absent")
    );
  };
  let nodes = 0;
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const visit = (v: unknown, depth: number): void => {
    if (Array.isArray(v)) return v.forEach((x) => visit(x, depth));
    if (!isElementNode(v)) return;
    const n: ElementNode = v,
      p = n.props;
    if (n.typeName === "Requirement") {
      const { sourceId, track, expectation } = p as {
        sourceId: string;
        track: TrackNo;
        expectation: "present" | "absent";
      };
      if (!ids.has(sourceId)) return add(`Requirement uses unknown source "${sourceId}".`);
      if (ctx.recordedTracks && expectation === "present" && !ctx.recordedTracks.includes(track))
        return add(`Track ${track} isn't recorded. Use one of ${ctx.recordedTracks.join(", ")}.`);
      if (asked && expectation === "present" && keptOut(sourceId) && !asked.has(sourceId))
        add(
          `${sourceId} is meant to stay out of the recording and the request doesn't name it. Leave it out, or ask with a Question.`,
        );
      const k = assertionId(sourceId, track),
        prev = seen.get(k);
      if (prev && prev !== expectation) return add(`${k} is required to be both present and absent.`);
      if (!prev) {
        seen.set(k, expectation);
        out.requirements.push({
          id: k,
          sourceId,
          track,
          expectation,
          origin: "model-proposed",
          confirmed: false,
        });
      }
      return;
    }
    out.components.push(n.typeName);
    if (++nodes > LIMITS.nodes) return add(`Use at most ${LIMITS.nodes} components.`);
    if (depth > MAX_DEPTH) return add("The layout is nested too deeply.");
    for (const s of [p.sourceId, p.againstId, p.about, ...(Array.isArray(p.sourceIds) ? p.sourceIds : [])])
      if (typeof s === "string" && !ids.has(s)) add(`${n.typeName} uses unknown source "${s}".`);
    if (n.typeName === "Effect" && p.effect === "duck" && p.strength !== "off") {
      if (typeof p.againstId !== "string")
        add("Effect duck needs againstId: whose voice lowers this source.");
      else if (p.againstId === p.sourceId) add("A source can't be ducked under itself.");
    }
    if (n.typeName === "Level" || n.typeName === "Listen")
      for (const s of [p.sourceId, p.againstId])
        if (typeof s === "string" && ids.has(s) && ids.get(s)!.heardAtDb === null)
          add(`${n.typeName} needs a recording where ${s} was heard, and there isn't one.`);
    if (n.typeName === "Question") {
      const o = Array.isArray(p.options) ? p.options.filter((x): x is string => !!text(x)) : [];
      if (o.length < 2 || o.length > 4) add("Question needs 2 to 4 options.");
      out.question = { prompt: String(p.prompt ?? ""), options: o };
    }
    if (n.typeName === "Panel") {
      out.panel = {
        title: String(p.title ?? ""),
        about: typeof p.about === "string" && ids.has(p.about) ? p.about : null,
      };
      if (!Array.isArray(p.controls) || !p.controls.length) add("Panel is empty.");
    }
    for (const [k, x] of Object.entries(p)) {
      if (typeof x === "string") {
        if (x.length > MAX_TEXT) add(`${n.typeName} text is too long.`);
        if (!/Id$|^about$/.test(k) && CLAIM.test(x))
          add(`${n.typeName} text claims a result or a change. Only measurements can do that.`);
      }
      visit(x, depth + 1);
    }
  };
  visit(parsed.root, 0);
  out.reply = text(parsed.root.props.reply);
  if (out.requirements.length > LIMITS.assertions) add("Too many requirements.");
  if (out.components.length < 2 && !out.requirements.length && !out.reply) add("The answer is empty.");
  out.ok = problems.length === 0;
  return out;
}
