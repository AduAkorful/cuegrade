# Cuegrade

**Know before you go live.** Say how your OBS recording should sound. Cuegrade makes the fix in real OBS, then records a short check and measures every track, so the result is proven by the recording and not by a setting.

![Cuegrade after a recorded check: DJ Mic, Decks and Crowd are heard in the file, and Booth Chat is silent](docs/proof.jpg)

_The proof screen, running against a disposable OBS. Each block lights up only if that sound is really in the recording._

[Watch the 76-second demo](https://youtu.be/1YqWCc2Ofa0). It is one real run: the real model, a real OBS, and the sound you hear comes out of OBS and the app as it happens. The sources are sound files and the DJ is an AI voice.

## Try it in two minutes

You don't need OBS or a key. Open the online demo at **https://cuegrade-rho.vercel.app**, or run the three commands under [Quick start](#quick-start) and open http://127.0.0.1:4310, then pick a sample. The answers in the samples are real model output, recorded against a real OBS.

The online demo doesn't call the AI or connect to an OBS. Anything the samples have no recorded answer for is matched by simple rules. To use your own OBS and live answers, run it on your computer.

**An interview**, where the guest was never recorded:

1. Type "Why is Guest missing?". You get the reason and the fix. Press **Put Guest back**.
2. Talkback is on the recording too. Press **Take it off**, then **Record a check**. Guest lights up only because the file now has their sound.
3. Type "Make Host sound warmer". Host takes over the screen and draws the tone curve it would add. **Hear it** plays the change before anything is written.

**A game stream**, where the game has no sound and a private call is in the mix:

1. Press **Put Game back**, then **Take it off** for Discord, then **Record a check**.
2. The check finds Mic 12 dB under Game. Press **Level it** to see both levels side by side and the 12 dB it would add.

Each request gets its own screen: a grid, a curve or level bars, depending on what you asked. Requests the samples have no recorded answer for are matched by simple rules, and the app says so.

## The problem

In OBS a guest can sound perfect in your headphones and never reach the recording. What decides it is spread across mute, monitoring and recording tracks, so you usually find out afterwards. The same goes for the work you would otherwise click through OBS to do: removing a fan, ducking music under your voice, keeping a private channel off the file.

## What it does

You type into one box. For example:

- "Drop the music when I talk"
- "Get rid of the fan noise on my mic"
- "Keep booth chat off the recording"
- "Record me and my guest, but not the producer"

Cuegrade shows the exact change in plain words with one button, writes it to OBS, reads it back, and lets you undo it. The level bars on every block are OBS's own meters, so a mute, a filter or a volume change shows as it happens. Then **Record a check** plays each source alone while OBS records, opens the file, and lights up only the sources that are really in it.

![Cuegrade answering "make Host sound warmer": the Host block fills the screen with the tone curve it would add, and the other sources step back to strips](docs/fix.jpg)

_A request answered on its own screen. The source it changes takes the room and shows the change; **Hear it** plays it before anything is written to OBS._

## Quick start

You need Node 22 or newer and [pnpm](https://pnpm.io).

```bash
pnpm install
```

```bash
pnpm build
```

```bash
pnpm start
```

Open http://127.0.0.1:4310. With no OBS and no key you can pick **An interview** or **A game stream** and try the screens on recorded, genuine output.

`pnpm install` may print a note that some build scripts were ignored. That is expected and nothing here needs them.

### Turn on live generation (the AI)

Without a key, simple rules match your words and the app says so. To let the model build the screen for each request:

1. Get a key at https://console.thesys.dev/keys.
2. Copy `.env.example` to `.env.local` and set `THESYS_API_KEY`.
3. Optionally name a model, for example `CUEGRADE_MODEL=anthropic/claude-sonnet-5.5`. The last `CUEGRADE_MODEL` line wins. If you set none, it uses `openai/gpt-6.2-sol`.
4. Restart `pnpm start`.

To use another OpenAI-compatible endpoint, set `CUEGRADE_BASE_URL` and `CUEGRADE_API_KEY` instead. The key is read on the server only and never reaches the browser.

### Use it with your OBS

1. Start OBS with your usual profile. Don't be streaming or recording.
2. Open **Tools → WebSocket Server Settings**, turn the server on (default port 4455) and copy the password.
3. In Cuegrade choose **Connect OBS** and paste the password. It stays in this browser tab's memory and is never saved.
4. Say what you want, read what will change, and press the one button. Choices such as how strong a filter is stay folded behind **Adjust**.
5. Try "remove the background noise from my mic". In OBS, open the source's Filters and you will see one named "Cuegrade noise removal". Press **Undo** and it is gone.
6. For proof rather than a look, choose **Record a check** and open the file OBS saved when asked.

Your own filters are never deleted. If a source already has one of the same kind, Cuegrade adjusts that one and switches it off on undo.

Can't connect? Import a scene collection, or check a recording you already made.

## What you can ask for

| In words                                     | What OBS gets                                    |
| -------------------------------------------- | ------------------------------------------------ |
| Who is on the recording, and on which tracks | Mute, monitoring and track settings              |
| Remove noise, gate, expand, compress, limit  | OBS's own filters, light, medium or strong       |
| Duck the music under a voice                 | A compressor on the music, keyed to that voice   |
| Louder or quieter, set a volume in dB        | The source's volume, kept between −60 and +20 dB |
| Mute, unmute, left or right, delay in ms     | The source's own settings                        |
| Warmer, brighter, less muddy                 | A three-band equalizer                           |

Things OBS can't do are said plainly and left alone: reverb and echo, editing, video, switching scenes, and starting a stream or a recording. Cuegrade never starts a stream.

## How it works

```
 you type ─► model writes a screen ─► checked ─► you approve ─► OBS ─► read back
                                                                  │
            Record a check ─► each source alone ─► measure the file ─► proof
```

**Two places do the work.** The browser tab talks to OBS directly over its WebSocket, on `ws://127.0.0.1` only, and measures recordings. The only server code is two routes: `/api/generate`, which forwards a request to the model, and `/api/capabilities`.

**1. Look.** On connect, Cuegrade reads OBS: every audio source, its mute, monitoring and track routing, and its filters (`src/obs`). A routing engine works out what is really recorded, because a source that is muted, inactive or monitor-only is not on the file whatever its tracks say (`src/engine/routes.ts`).

**2. Ask.** Your words go to the model with a small, allowlisted summary of the setup. Source names are replaced with "Source 1", "Source 2" unless you choose otherwise, and the app tells you what is sent before the first request (`src/openui/context.ts`, `src/server/provider.ts`).

**3. Draw.** The model replies with a short [OpenUI Lang](https://www.openui.com) program. The official renderer draws it in the picture using the components in `src/openui/library.tsx`: a track grid with one question, level bars, a tone curve, a preview of the filters to add, or a reason a guest is missing. The screen is different for each request.

**4. Check.** Every program is validated before anything is drawn (`src/openui/guard.ts`): sources that don't exist, contradictions and out-of-range values are rejected, and a bad one gets one repair attempt. The model only chooses controls and starting values. It never supplies a measurement or a verdict, and it cannot change OBS.

**5. Approve and write.** The planner turns the request into at most 64 typed changes (`src/engine/planner.ts`). You see them in words. Pressing the button uses a one-use confirmation tied to that exact change. If OBS changed since the preview, the write is refused. Every write is read back from OBS, and Undo restores the exact earlier state (`src/live/session.ts`).

**6. Prove.** **Record a check** starts a short OBS recording, hears each source alone, then you open the saved file. The browser decodes it, cuts it into 10 millisecond blocks of energy and compares each source's turn against the quiet baseline recorded first (`src/proof`). A block lights up only if its sound is really there. Nothing is uploaded.

### Where OpenUI comes in

OpenUI is the interface. A fixed screen would have to guess the problem in advance. Here the screen is built for the request: the same app shows a track grid for a missing guest, level bars for a quiet mic, and a preview of a compressor for ducking. The component library, its JSON schema and the system prompt are all generated from one definition (`pnpm openui:spec`), and the validator checks against that schema, so the model can only reach controls that exist.

### Layout

| Path                    | What is in it                                                     |
| ----------------------- | ----------------------------------------------------------------- |
| `app/`                  | The page, styles and the two server routes                        |
| `src/components/`       | The screen: blocks, level bars, motion, panels, dialogs           |
| `src/openui/`           | The component library, prompt, context, and the validator         |
| `src/engine/`           | Routing, wishes, effects and the planner, all pure functions      |
| `src/obs/`, `src/live/` | The OBS connection, one write at a time with one-use confirmation |
| `src/proof/`            | Recording analysis: alignment, measurement and the verdict        |
| `src/state/`            | The store, view state and the sample scenes                       |
| `src/server/`           | The model provider and the same-origin gate                       |
| `scripts/obs/`          | A disposable OBS for tests and a demo scene                       |
| `fixtures/`             | Recordings and OBS exports captured from real OBS                 |

## Privacy and safety

- The page talks to OBS on your own computer, straight from the browser. It accepts no other address, and the page's security policy only allows `ws://127.0.0.1` and `ws://localhost`. It never starts a stream.
- Recordings are measured in the browser and never uploaded. Listening copies stay in this browser until you delete them.
- If OBS changed since a fix was prepared, the fix is refused. Every write is read back from OBS.
- It stops only a recording it started, and it won't change anything while OBS is recording.
- It can't delete a source, change a device, or touch scenes. One write holds at most 64 changes, so it stays small enough to read back and undo.
- For your own setup, the app asks before sending anything to the model, and source names are replaced with "Source 1", "Source 2" unless you choose otherwise. The OBS password is never sent to the model or saved.
- If you host it, the model call is the only thing the server does, and anyone who can open the page can spend your key. A same-origin check and a per-instance rate limit are built in, but set a spending limit with your provider as well.

## Tests

```bash
pnpm test
```

```bash
pnpm build && pnpm test:e2e
```

`pnpm test` runs the unit tests and `pnpm test:e2e` runs the browser tests, which need Google Chrome.

The live tests drive a disposable copy of OBS, never your own. They need Ubuntu and `bubblewrap`, and the OBS listens on port 4466 instead of the usual 4455. `pnpm obs:fetch` unpacks OBS Studio, Xvfb and espeak-ng from the Ubuntu archive into `.obs-sandbox/` without installing anything system-wide. Delete that folder to remove it.

```bash
pnpm obs:fetch
```

```bash
pnpm obs:start
```

Then, in another terminal:

```bash
pnpm obs:setup && pnpm build && pnpm test:live
```

`pnpm typecheck` and `pnpm lint` check the types and style.

Code is under the [MIT licence](LICENSE).
