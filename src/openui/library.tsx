"use client";
import { createLibrary, defineComponent, useIsStreaming } from "@openuidev/react-lang";
import { z } from "zod/v4";
import * as P from "@/components/panels";
import { OUT_OF_REACH } from "@/components/panels";
import { EFFECTS, SETTINGS, STRENGTHS } from "@/engine/effects";

const track = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal(6)]);
const source = z.string().describe("A source ID from CONTEXT"),
  db = z.number().min(-12).max(12);

const Requirement = defineComponent({
  name: "Requirement",
  description:
    "One wish: this source must be present on, or absent from, this track. Never drawn as a control; it updates the sentence above the picture.",
  props: z.object({ sourceId: source, track, expectation: z.enum(["present", "absent"]) }),
  component: () => null,
});
const Why = defineComponent({
  name: "Why",
  description: "Plain-words reason this source is or isn't recorded, read from OBS.",
  props: z.object({ sourceId: source }),
  component: ({ props }) => <P.Why id={props.sourceId} />,
});
const FixRoute = defineComponent({
  name: "FixRoute",
  description:
    "Shows the exact OBS change that makes this source match what the person wants, with a button to make it. Leaves headphones as they are.",
  props: z.object({ sourceId: source }),
  component: function C({ props }) {
    return <P.FixRoute id={props.sourceId} streaming={useIsStreaming()} />;
  },
});
const Level = defineComponent({
  name: "Level",
  description:
    "Compares how loud a source was recorded against another, with a volume slider and a live preview.",
  props: z.object({ sourceId: source, againstId: source.optional() }),
  component: function C({ props }) {
    return <P.Level id={props.sourceId} against={props.againstId ?? null} streaming={useIsStreaming()} />;
  },
});
const Tone = defineComponent({
  name: "Tone",
  description:
    "Low, mid and high sliders for a source's tone in dB, with a live preview. The numbers are starting positions.",
  props: z.object({ sourceId: source, low: db, mid: db, high: db }),
  component: function C({ props }) {
    return (
      <P.ToneControl
        id={props.sourceId}
        low={props.low}
        mid={props.mid}
        high={props.high}
        streaming={useIsStreaming()}
      />
    );
  },
});
const Effect = defineComponent({
  name: "Effect",
  description:
    "One of OBS's own audio filters on a source, with Off, Light, Medium and Strong to choose from. noise: remove hiss, hum, fan noise. gate: silence between words. expander: gentler gate. compressor: even out loud and quiet. duck: lower this source while againstId talks. limiter: stop clipping and peaks. boost: louder than the fader allows. lift: raise quiet parts. flip: invert polarity.",
  props: z.object({
    sourceId: source,
    effect: z.enum(EFFECTS),
    strength: z.enum(STRENGTHS),
    againstId: source.optional().describe("Only for duck: whose voice lowers this source"),
  }),
  component: function C({ props }) {
    return (
      <P.Effect
        id={props.sourceId}
        effect={props.effect}
        strength={props.strength}
        against={props.againstId ?? null}
        streaming={useIsStreaming()}
      />
    );
  },
});
const Setting = defineComponent({
  name: "Setting",
  description:
    "A source setting in OBS. volume: the fader in dB, -60 to 20, 0 is unchanged. mute: value 0 sound on, 1 muted. headphones: 0 recording only, 1 both, 2 headphones only. balance: -100 left to 100 right, 0 centre. delay: sync offset in milliseconds, -950 to 20000.",
  props: z.object({ sourceId: source, setting: z.enum(SETTINGS), value: z.number() }),
  component: function C({ props }) {
    return (
      <P.Setting
        id={props.sourceId}
        setting={props.setting}
        value={props.value}
        streaming={useIsStreaming()}
      />
    );
  },
});
const Listen = defineComponent({
  name: "Listen",
  description: "Plays this source's part of the latest recording, and the one before it when there is one.",
  props: z.object({ sourceId: source }),
  component: ({ props }) => <P.Listen id={props.sourceId} />,
});
const TrackGrid = defineComponent({
  name: "TrackGrid",
  description:
    "Grid of sources and tracks where the person can switch each cell on or off. For separate tracks.",
  props: z.object({
    sourceIds: z.array(z.string()).optional().describe("Source IDs, most relevant first. Omit for all."),
  }),
  component: ({ props }) => <P.TrackGrid ids={props.sourceIds ?? null} />,
});
const Note = defineComponent({
  name: "Note",
  description: "One short piece of guidance. Never a result.",
  props: z.object({ text: z.string() }),
  component: ({ props }) => <p>{props.text}</p>,
});
const CantDo = defineComponent({
  name: "CantDo",
  description:
    "Draws what Cuegrade and OBS can't do, with the nearest thing they can as one button. reverb: add reverb or echo to a voice. echo: remove echo or room sound. stream: start or stop a stream. record: start or stop a real recording. edit: change a recording already made. video: scenes, cameras, overlays or video settings. sourceId is the voice it is about, when there is one.",
  props: z.object({ what: z.enum(OUT_OF_REACH), sourceId: source.optional() }),
  component: ({ props }) => <P.CantDo what={props.what} id={props.sourceId ?? null} />,
});
const controls = [Why, FixRoute, Level, Tone, Effect, Setting, Listen, TrackGrid, Note, CantDo];
const control = z.union(controls.map((c) => c.ref) as unknown as [typeof Note.ref, ...(typeof Note.ref)[]]);
const Panel = defineComponent({
  name: "Panel",
  description:
    "A small set of controls that opens inside one source's block, or across the picture when it covers several.",
  props: z.object({
    title: z.string(),
    controls: z.array(control).describe("1 to 4"),
    about: source.optional().describe("The source this panel belongs to"),
  }),
  component: ({ props, renderNode }) => <>{renderNode(props.controls)}</>,
});
/** Drawn by the talk box, next to where the person typed. */
const Question = defineComponent({
  name: "Question",
  description: "Asks what the person meant. Each option is a complete request they can pick.",
  props: z.object({ prompt: z.string(), options: z.array(z.string()).describe("2 to 4") }),
  component: () => null,
});
const Stage = defineComponent({
  name: "Stage",
  description: "The answer to one request.",
  props: z.object({
    requirements: z.array(Requirement.ref).describe("Only cells this request changes; may be empty"),
    show: z
      .union([Panel.ref, Question.ref])
      .nullable()
      .optional()
      .describe("One panel, one question, or null"),
    reply: z.string().optional().describe("At most 2 short sentences"),
  }),
  component: ({ props, renderNode }) => <>{props.show ? renderNode(props.show) : null}</>,
});

export const library = createLibrary({
  root: "Stage",
  components: [Stage, Requirement, Panel, Question, ...controls] as never,
  componentGroups: [
    { name: "Answer", components: ["Stage", "Requirement", "Panel", "Question"] },
    { name: "Who is recorded", components: ["Why", "FixRoute", "TrackGrid"] },
    { name: "Sound", components: ["Level", "Tone", "Effect", "Setting", "Listen"] },
    { name: "Words", components: ["Note", "CantDo"] },
  ],
});
