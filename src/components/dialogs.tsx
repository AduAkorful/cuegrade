"use client";
import { useEffect, useState, type FormEvent } from "react";
import { DEMO, RUN_LOCALLY } from "@/demo";
import { TRACKS, type TrackNo } from "@/domain/schemas";
import { IMPORT_MAX_BYTES, importSetup } from "@/obs/import";
import { canPickFolder, clear, folderState, forgetFolder, pickFolder } from "@/media/evidence";
import { browserKit } from "@/media/kit";
import { mapFromMetadata, type ProbedAudio } from "@/proof/mapping";
import { waveform } from "@/proof/measure";
import { PLAN } from "@/live/rehearsal";
import { VERDICT, exportJson, exportMarkdown } from "@/state/export";
import { actions, contextFor, session, useStore, useView } from "@/state/store";
import { dB } from "@/state/view";
import { Modal, Problem, clock, cx } from "./ui";

const Err = () => {
  const e = useStore((s) => s.error);
  return e ? <Problem>{e}</Problem> : null;
};
const text = (e: unknown) => (e instanceof Error ? e.message : "That didn’t work. Try again.");

/** On the hosted demo, every way to connect leads here: a page on the internet shouldn't reach into your OBS. */
function RunLocally() {
  return (
    <Modal title="Use your own OBS" onClose={actions.close}>
      <p>
        This is the online demo. It runs on recorded samples, so it never talks to an OBS. To check and fix
        your own setup, run Cuegrade on the computer where OBS is. It takes three commands.
      </p>
      <p className="low">There it talks to OBS straight from your browser, on that computer only.</p>
      <div className="bs">
        <a className="b" href={RUN_LOCALLY} target="_blank" rel="noreferrer">
          How to run it
        </a>
        <button type="button" className="b q" onClick={() => actions.open("import")}>
          Import a setup instead
        </button>
      </div>
    </Modal>
  );
}
function Connect() {
  if (DEMO) return <RunLocally />;
  return <ConnectObs />;
}
function ConnectObs() {
  const { busy, stale, mode } = useStore(),
    [url, setUrl] = useState("ws://127.0.0.1:4455"),
    [pw, setPw] = useState("");
  const go = async (e: FormEvent) => {
    e.preventDefault();
    if (await actions.connect(url, pw)) setPw("");
  };
  return (
    <Modal
      title={mode === "live-obs" && stale ? "Reconnect OBS" : "Connect your OBS"}
      onClose={actions.close}
    >
      <ol className="steps">
        <li>
          In OBS, open <b>Tools</b>, then <b>WebSocket Server Settings</b>.
        </li>
        <li>
          Turn on <b>Enable WebSocket server</b>.
        </li>
        <li>
          Press <b>Show Connect Info</b> and copy the password.
        </li>
      </ol>
      <form onSubmit={go} className="form">
        <label>
          Password
          <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="off" />
        </label>
        <details>
          <summary>Address</summary>
          <label>
            Only change this if you changed the port in OBS
            <input value={url} onChange={(e) => setUrl(e.target.value)} required spellCheck={false} />
          </label>
        </details>
        <p className="low">
          This page talks to OBS straight from your browser, on this computer only. Your browser may ask for
          permission. The password isn’t saved or sent anywhere, and connecting changes nothing in OBS.
        </p>
        <Err />
        <div className="bs">
          <button className="b" disabled={busy === "connect"}>
            {busy === "connect" ? "Connecting…" : "Connect"}
          </button>
          <button type="button" className="b q" onClick={() => actions.open("import")}>
            Import a setup instead
          </button>
        </div>
      </form>
    </Modal>
  );
}
function Import() {
  const [scene, setScene] = useState<File | null>(null),
    [ini, setIni] = useState<File | null>(null),
    [err, setErr] = useState<string | null>(null);
  const go = async (e: FormEvent) => {
    e.preventDefault();
    if (!scene) return;
    try {
      if (scene.size > IMPORT_MAX_BYTES || (ini && ini.size > IMPORT_MAX_BYTES))
        throw new Error("That file is too large to be an OBS setup.");
      const snap = importSetup(await scene.text(), ini ? await ini.text() : null);
      actions.close();
      actions.openImported(snap, scene.name.replace(/\.json$/i, "").slice(0, 80));
    } catch (x) {
      setErr(text(x));
    }
  };
  return (
    <Modal title="Import an OBS setup" onClose={actions.close}>
      <form onSubmit={go} className="form">
        <label>
          Scene collection
          <input
            type="file"
            accept=".json,application/json"
            required
            onChange={(e) => setScene(e.target.files?.[0] ?? null)}
          />
          <small>In OBS, choose Scene Collection, then Export.</small>
        </label>
        <label>
          Profile settings, optional
          <input type="file" accept=".ini,text/plain" onChange={(e) => setIni(e.target.files?.[0] ?? null)} />
          <small>The basic.ini file from Profile, then Export. It shows which tracks are recorded.</small>
        </label>
        <p className="low">
          Files are read in this browser and not uploaded. An imported setup can be checked but not changed.
        </p>
        {err && <Problem>{err}</Problem>}
        <div className="bs">
          <button className="b" disabled={!scene}>
            Import setup
          </button>
        </div>
      </form>
    </Modal>
  );
}
/** The button says it records. Pressing it is the agreement. */
function Check() {
  const s = useStore(),
    v = useView()!,
    [dir, setDir] = useState<{ name: string; ready: boolean } | null>(null),
    [can] = useState(canPickFolder);
  useEffect(() => {
    void folderState()
      .then(setDir)
      .catch(() => {});
  }, []);
  const cues = [...new Set(s.assertions.map((a) => a.sourceId))].flatMap(
      (id) => v.blocks.find((b) => b.id === id) ?? [],
    ),
    media = (b: (typeof cues)[number]) => b.source.flags.includes("media"),
    secs =
      Math.ceil(
        (PLAN.baselineSec +
          1.5 +
          cues.reduce((n, b) => n + (media(b) ? PLAN.gapSec + 5 : PLAN.speakLeadSec + PLAN.speakSec), 0)) /
          5,
      ) * 5;
  return (
    <Modal
      title="Record a check"
      onClose={actions.close}
      footer={
        <>
          <button className="b" disabled={!!s.busy} onClick={() => void actions.record("cuegrade")}>
            {s.busy === "run" ? "Starting…" : "Record now"}
          </button>
          <button className="b q" disabled={!!s.busy} onClick={() => void actions.record("manual")}>
            I’ll press Record in OBS myself
          </button>
        </>
      }
    >
      <p>OBS records for about {secs} seconds while each source is heard on its own:</p>
      <ol className="cues">
        <li>
          <span>A quiet moment</span>
        </li>
        {cues.map((b) => (
          <li key={b.id} style={{ "--c": b.hue[0] } as React.CSSProperties}>
            <b>{b.name}</b> <span>{media(b) ? "plays by itself" : "makes sound when its name comes up"}</span>
          </li>
        ))}
      </ol>
      <p>
        Make sure everyone who will be heard knows they’re being recorded. Nothing is streamed or uploaded.
      </p>
      {can && (
        <div className="box">
          {dir?.ready ? (
            <p>
              Cuegrade will open the recording from <b>{dir.name}</b>.{" "}
              <button className="link" onClick={() => void forgetFolder().then(() => setDir(null))}>
                Forget this folder
              </button>
            </p>
          ) : (
            <>
              <p>
                At the end you’ll be asked to open the recording. To skip that step, choose the folder OBS
                saves to.
              </p>
              <button
                className="b q"
                onClick={() =>
                  void pickFolder()
                    .then((d) => d && setDir(d))
                    .catch(() => {})
                }
              >
                {dir ? `Allow ${dir.name} again` : "Choose folder"}
              </button>
            </>
          )}
        </div>
      )}
      <p className="low">
        Already have a recording?{" "}
        <button
          className="link"
          onClick={() => {
            actions.confirm();
            actions.open("manual");
          }}
        >
          Check that instead
        </button>
      </p>
      <Err />
    </Modal>
  );
}

interface Stream extends ProbedAudio {
  wave: [number, number][];
}
function Manual() {
  const s = useStore(),
    snap = s.snapshot!,
    ids = [...new Set(s.assertions.map((a) => a.sourceId))],
    [file, setFile] = useState<{ f: File; sec: number; streams: Stream[] } | null>(null),
    [busy, setBusy] = useState<string | null>(null),
    [err, setErr] = useState<string | null>(null);
  const [map, setMap] = useState<Record<number, TrackNo | 0>>({}),
    [win, setWin] = useState<Record<string, [number, number]>>({}),
    [active, setActive] = useState("quiet"),
    [view, setView] = useState(0);
  const guard = async (l: string, f: () => Promise<void>) => {
    setBusy(l);
    setErr(null);
    try {
      await f();
    } catch (e) {
      setErr(text(e));
    } finally {
      setBusy(null);
    }
  };
  const choose = (f: File) =>
    guard("Reading the recording…", async () => {
      const p = await browserKit.probe(f),
        known = mapFromMetadata(p.audio, snap),
        streams: Stream[] = [];
      for (const a of p.audio)
        streams.push({ ...a, wave: waveform((await browserKit.decode(f, a)).blocks, 480) });
      setFile({ f, sec: p.durationSec, streams });
      setMap(
        Object.fromEntries(
          p.audio.map((a) => [
            a.streamIndex,
            known.find((m) => m.streamIndex === a.streamIndex)?.obsTrack ?? 0,
          ]),
        ),
      );
      setWin({});
      setActive("quiet");
    });
  const rows = [
      { id: "quiet", name: "Quiet moment" },
      ...ids.map((id) => ({ id, name: snap.sources.find((x) => x.id === id)?.name ?? id })),
    ],
    used = Object.values(map).filter(Boolean),
    dup = new Set(used).size !== used.length,
    ready = file && rows.every((r) => win[r.id]) && used.length > 0 && !dup,
    sec = file?.sec ?? 1;
  const place = (t: number) => {
    const end = Math.min(Math.floor(sec * 10) / 10, Math.round((t + (active === "quiet" ? 2 : 4)) * 10) / 10);
    setWin({ ...win, [active]: [t, end] });
    const i = rows.findIndex((r) => r.id === active);
    if (rows[i + 1]) setActive(rows[i + 1]!.id);
  };
  const run = () =>
    guard("Measuring every track…", async () => {
      const w = (id: string) => ({ startSec: win[id]![0], endSec: win[id]![1] });
      actions.finish(
        await session.analyzeFile({
          file: file!.f,
          assertions: s.assertions.map((a) => ({ ...a, confirmed: true })),
          title: s.title || "Check",
          snapshot: snap,
          mappings: file!.streams.flatMap((x) =>
            map[x.streamIndex]
              ? [
                  {
                    obsTrack: map[x.streamIndex] as TrackNo,
                    streamIndex: x.streamIndex,
                    audioOrdinal: x.audioOrdinal,
                    basis: "confirmed-user" as const,
                  },
                ]
              : [],
          ),
          baseline: w("quiet"),
          windows: ids.map((id) => ({ sourceId: id, ...w(id) })),
        }),
      );
      actions.confirm();
    });
  const st = file?.streams[view];
  return (
    <Modal
      wide
      title="Check a recording you made"
      onClose={actions.close}
      footer={
        file ? (
          <button className="b" disabled={!ready || !!busy} onClick={() => void run()}>
            {busy ?? "Check this recording"}
          </button>
        ) : undefined
      }
    >
      {!file ? (
        <>
          <p>
            Record up to two minutes in OBS: a quiet moment first, then each source on its own, one at a time.
          </p>
          <label className="drop">
            {busy ?? "Choose an MKV or MP4 recording"}
            <small>It stays on this computer.</small>
            <input
              type="file"
              className="sr"
              accept=".mkv,.mp4,.mov,video/*"
              disabled={!!busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void choose(f);
              }}
            />
          </label>
        </>
      ) : (
        <>
          <h3>1. Match the tracks</h3>
          <ul className="streams">
            {file.streams.map((x, i) => (
              <li key={x.streamIndex}>
                <button className="b q" aria-pressed={view === i} onClick={() => setView(i)}>
                  Stream {i + 1}
                </button>
                <span className="low">{x.title || "No name in the file"}</span>
                <label>
                  is{" "}
                  <select
                    value={map[x.streamIndex] ?? 0}
                    onChange={(e) =>
                      setMap({ ...map, [x.streamIndex]: Number(e.target.value) as TrackNo | 0 })
                    }
                  >
                    <option value={0}>Not used</option>
                    {TRACKS.map((t) => (
                      <option key={t} value={t}>
                        OBS track {t}
                      </option>
                    ))}
                  </select>
                </label>
              </li>
            ))}
          </ul>
          {dup && <Problem>Match each track to a different stream.</Problem>}
          <h3>2. Mark when each source was heard</h3>
          <p className="low">
            Pick a row, then click the waveform where it starts. Adjust the times if you need to.
          </p>
          {st && (
            <button
              type="button"
              className="wave"
              aria-label="Set the start of the selected row"
              onClick={(e) => {
                const b = e.currentTarget.getBoundingClientRect();
                place(
                  e.detail === 0
                    ? 0
                    : Math.max(0, Math.round(((e.clientX - b.left) / b.width) * sec * 10) / 10),
                );
              }}
            >
              {rows.map(
                (r) =>
                  win[r.id] && (
                    <span
                      key={r.id}
                      className={r.id === active ? "on" : ""}
                      style={{
                        left: `${(win[r.id]![0] / sec) * 100}%`,
                        width: `${(Math.max(0, win[r.id]![1] - win[r.id]![0]) / sec) * 100}%`,
                      }}
                    >
                      {r.name}
                    </span>
                  ),
              )}
              <svg viewBox="0 0 480 100" preserveAspectRatio="none" aria-hidden="true">
                <path
                  d={st.wave
                    .map(
                      ([a, b], i) => `M${i},${50 - Math.max(b, 0.01) * 46}V${50 - Math.min(a, -0.01) * 46}`,
                    )
                    .join("")}
                />
              </svg>
            </button>
          )}
          <div className="marks">
            {rows.map((r) => (
              <div key={r.id} className={cx(active === r.id && "on")}>
                <label>
                  <input type="radio" name="cue" checked={active === r.id} onChange={() => setActive(r.id)} />
                  {r.name}
                </label>
                {([0, 1] as const).map((i) => (
                  <label key={i}>
                    {i ? "to" : "from"}
                    <input
                      type="number"
                      step={0.1}
                      min={0}
                      max={sec}
                      aria-label={`${r.name} ${i ? "end" : "start"} in seconds`}
                      value={win[r.id]?.[i] ?? ""}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        setWin({
                          ...win,
                          [r.id]: i ? [win[r.id]?.[0] ?? 0, n] : [n, win[r.id]?.[1] ?? n + 3],
                        });
                      }}
                    />
                  </label>
                ))}
              </div>
            ))}
          </div>
          <p className="low">The recording is {clock(sec)} long.</p>
        </>
      )}
      {err && <Problem>{err}</Problem>}
    </Modal>
  );
}
function Privacy() {
  const s = useStore(),
    [alias, setAlias] = useState(true);
  if (!s.snapshot) return null;
  return (
    <Modal
      title="Before the AI sees anything"
      onClose={() => {
        useStore.setState({ pending: null });
        actions.close();
      }}
      footer={
        <button className="b" onClick={() => void actions.setAliases(alias)}>
          Continue
        </button>
      }
    >
      <p>
        What you type and a short list of settings go to {s.caps?.model?.via ?? "the AI provider"}. Audio,
        file paths, passwords and OBS files are never sent. What each source is, such as “guest” or “music”,
        is sent. A name you typed in Cuegrade never is.
      </p>
      <fieldset className="opts">
        <legend>Source names</legend>
        {(
          [
            [true, "Use stand-ins", "“Source 1”, “Source 2”. Names you type are swapped too."],
            [false, "Share real names", "The AI can understand names like “Guest mic”."],
          ] as const
        ).map(([v, l, h]) => (
          <label key={l}>
            <input type="radio" name="alias" checked={alias === v} onChange={() => setAlias(v)} />
            <span>
              <b>{l}</b>
              {h}
            </span>
          </label>
        ))}
      </fieldset>
      <details>
        <summary>See exactly what is sent</summary>
        <pre>{JSON.stringify(contextFor(alias), null, 2)}</pre>
      </details>
    </Modal>
  );
}
function Save() {
  const s = useStore(),
    [t, setT] = useState(s.title || "My check");
  return (
    <Modal title="Save this check" onClose={actions.close}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          actions.save(t);
        }}
      >
        <label>
          Name
          <input value={t} onChange={(e) => setT(e.target.value)} maxLength={80} required />
        </label>
        <p className="low">
          Keeps what you asked for and this result in this browser. Open it before your next session to see
          what changed in OBS.
        </p>
        <div className="bs">
          <button className="b">Save check</button>
        </div>
      </form>
    </Modal>
  );
}
const BY = {
  live: "Written by",
  replay: "Recorded earlier from",
  rules: "Made by simple rules, no AI",
  button: "Opened by a button, no AI",
} as const;
function Details() {
  const s = useStore(),
    v = useView()!,
    r = v.latest,
    g = s.gen,
    name = (id: string) =>
      s.snapshot!.sources.find((x) => x.id === id)?.name ??
      r?.snapshot.sources.find((x) => x.id === id)?.name ??
      id;
  return (
    <Modal
      wide
      title="How Cuegrade knows"
      onClose={actions.close}
      footer={
        r ? (
          <>
            <button className="b q" onClick={() => exportMarkdown(r)}>
              Save as a report
            </button>
            <button className="b q" onClick={() => exportJson(r)}>
              Save the raw data
            </button>
          </>
        ) : undefined
      }
    >
      {r && (
        <>
          <p>
            {r.mode === "fixture"
              ? "Sample data: a recording made earlier in a real OBS test setup, not in your OBS."
              : `Recorded ${new Date(r.createdAt).toLocaleString()}.`}{" "}
            {r.durationSec.toFixed(1)} seconds, every track measured.
            {!v.current && " Something has changed since, so this no longer counts as proof."}
          </p>
          <div className="scroll">
            <table className="checks">
              <thead>
                <tr>
                  <th>Source</th>
                  <th>Track</th>
                  <th>You asked for</th>
                  <th>Result</th>
                  <th>Loudness</th>
                </tr>
              </thead>
              <tbody>
                {r.assertions.map((a) => {
                  const c = r.checks.find((x) => x.assertionId === a.id),
                    m = r.measurements.find((x) => x.sourceId === a.sourceId && x.track === a.track);
                  return (
                    <tr key={a.id}>
                      <th scope="row">{name(a.sourceId)}</th>
                      <td>{a.track}</td>
                      <td>{a.expectation === "present" ? "Heard" : "Silent"}</td>
                      <td className={c?.verdict} title={c?.explanation}>
                        {c ? VERDICT[c.verdict] : "Unknown"}
                      </td>
                      <td>{m ? dB(m.rmsDbfs) : "n/a"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <details>
            <summary>What this doesn’t prove</summary>
            <ul>
              {r.limitations.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </details>
          <details>
            <summary>Fingerprints</summary>
            <p className="low code">
              Recording {r.recordingHash}
              <br />
              Settings {r.configHash}
              <br />
              Requests {r.contractHash}
              <br />
              {r.analyzerVersion}, {r.thresholdVersion}
            </p>
          </details>
        </>
      )}
      {g.program && (
        <>
          <h3>The last panel</h3>
          <p>
            {BY[g.source]}
            {g.model ? ` ${g.model}` : ""}
            {g.ms ? `, in ${(g.ms / 1000).toFixed(1)} seconds` : ""}.{" "}
            {g.repaired ? "It was sent back once to fix a mistake. " : ""}It passed the checks for known
            sources, safe sizes and no claims of success.
          </p>
          <details>
            <summary>See the OpenUI program</summary>
            <pre>{g.program}</pre>
          </details>
          {g.sent && (
            <details>
              <summary>See what was sent</summary>
              <pre>{JSON.stringify(g.sent, null, 2)}</pre>
            </details>
          )}
        </>
      )}
      <Err />
    </Modal>
  );
}
function About() {
  const [done, setDone] = useState(false),
    [err, setErr] = useState<string | null>(null);
  return (
    <Modal title="How Cuegrade works" onClose={actions.close}>
      <ol className="steps">
        <li>
          <b>Say who should be on the recording.</b> Each audio source in OBS gets its own block.
        </li>
        <li>
          <b>Fix what’s wrong.</b> Every button shows the exact change it makes in OBS, and you can undo it.
        </li>
        <li>
          <b>Record a check.</b> Each source is heard on its own while OBS records for under a minute.
        </li>
        <li>
          <b>Hear it.</b> Cuegrade measures every track in the file. A block only lights up when the recording
          has that sound.
        </li>
      </ol>
      <p className="low">
        It tells you what is on a recording and how loud, not whether it’s good. It doesn’t check live
        streams, and it can’t tell voices apart when people talk over each other.
      </p>
      <div className="box">
        <p>Recordings you check are kept in this browser only, with a listening copy of each track.</p>
        <button
          className="b q"
          disabled={done}
          onClick={() =>
            void clear()
              .then(() => setDone(true))
              .catch((e) => setErr(text(e)))
          }
        >
          {done ? "Copies deleted" : "Delete these copies"}
        </button>
        <p className="low">Your own files in OBS aren’t touched.</p>
        {err && <Problem>{err}</Problem>}
      </div>
    </Modal>
  );
}
const ALL = {
  connect: Connect,
  import: Import,
  check: Check,
  manual: Manual,
  privacy: Privacy,
  save: Save,
  details: Details,
  about: About,
};
export function Dialogs() {
  const d = useStore((s) => s.dialog),
    ready = useStore((s) => s.ready);
  if (!d || !ready) return null;
  const C = ALL[d];
  return <C key={d} />;
}
