# Demo video: script, setup and submission copy

Target: **60 seconds**, one continuous real run, no mock-ups. Every line below was rehearsed against the real app, the real model and a real OBS Studio 32.1.0 (a disposable copy). Timings are from that rehearsal.

## What the judges score, and where the video answers it

The Application track scores **usefulness**, **interface fit** and **UX polish**, 1 to 5 each. The video is built so each one is visible in the first 40 seconds.

| Score         | What a judge should think                                                     | Where it shows                                                                                    |
| ------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Usefulness    | "This is a real problem, and it fixed it in the real tool."                   | Shots 1, 3 and 5: a guest missing from a recording, fixed in OBS, then proven                     |
| Interface fit | "The screen is different each time because the AI built it for that request." | Shots 2 and 4: a track grid with one question, then a preview of two filters, then a proof screen |
| UX polish     | "One box, one button, undo, and the sound moves."                             | Live level bars throughout, one button per change, Undo shown once                                |

## Rules for the recording

- **Record a real run.** The only allowed edit is cutting the wait during "Record a check", and that cut carries an on-screen label (shot 5).
- **Say what is live.** Everything here is the real model and a real OBS. Don't say "instantly" about the check. Don't claim anything about a real microphone or someone else's setup; it hasn't been tested.
- **Don't promise noise numbers.** Say the filter was added and the level bars react. Don't say how many decibels of noise it removed.
- **Large and slow.** 1440 by 900 or larger, browser zoom 110%, mouse moves slowly, narration over the sound, not under it.
- **Audio:** capture system audio. Keep the test sounds quiet under your voice until shot 6, where the result plays on its own.

## Setup (once, before recording)

You need the project built and the model key in `.env.local`. The model is read from the last `CUEGRADE_MODEL` line, which should be `anthropic/claude-sonnet-5.5`.

```bash
pnpm obs:fetch
```

```bash
pnpm obs:start
```

In another terminal:

```bash
pnpm obs:demo
```

```bash
pnpm build && pnpm start
```

Open http://127.0.0.1:4310, choose **Connect OBS**, press **Address**, enter `ws://127.0.0.1:4466` and the password in `.obs-sandbox/password`. Reset to the broken start any time with `pnpm obs:demo`, then press **Refresh**.

Before each take: no old filters on Host or Music, Guest set to "Monitor Only", Talkback on track 1. `pnpm obs:demo` does all of that.

Open a second window on OBS's **Filters** for Host. You will cut to it once.

## The script

| Time           | On screen                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Say                                                                                                                       | Proof it is real                                                                                   |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| **0 to 6 s**   | Connected, four blocks with live bars moving. Guest reads "Set to stay out" and won't be recorded.                                                                                                                                                                                                                                                                                                                                                                                                                                                        | "In OBS a guest can sound perfect in your headphones and never reach the recording. You find out afterwards."             | The bars are OBS's own meters.                                                                     |
| **6 to 16 s**  | Type: _Record me, my guest and the music, but not talkback. Give me and my guest our own tracks._ The screen becomes a track grid and one question: **Do you still want Guest in your headphones?**                                                                                                                                                                                                                                                                                                                                                       | "I just say what I want. OpenUI builds the exact tool for this setup: the track grid, and the one question that matters." | Real model answer, about 7 seconds. Let the wait show, or cut with a small "Sonnet 5.5, live" tag. |
| **16 to 24 s** | Point at the two lines under the button: _Ticks track 3 for Guest. Switches Guest from Monitor Only to Monitor and Output._ Press **Yes, and record them**. The line "Done in OBS, and read back" appears.                                                                                                                                                                                                                                                                                                                                                | "It shows the exact change. I approve it, and it reads it back from OBS."                                                 | The readback line. Hold it for one second.                                                         |
| **24 to 36 s** | Type: _Remove the background noise from my mic and duck the music under my voice._ A different screen appears: two lines, _Adds a Noise Suppression filter on Host (medium)_ and _Adds a Compressor with sidechain ducking filter on Music (medium, lowered by Host)_, one button. Press **Apply in OBS**. Cut for two seconds to OBS's Filters window showing **Cuegrade noise removal**. Back in Cuegrade, the message reads "Done in OBS, and read back". Watch the Music bars while Host speaks; mention the dip only if you can see it in your take. | "Anything I'd click through in OBS, I can type. That's real OBS filters, and the music is set to duck under my voice."    | The filter listed in OBS itself.                                                                   |
| **36 to 50 s** | Press **Record a check**, then **Record now**. Label: **"54 seconds, sped up"**. Open the file when asked. The blocks light up and the headline becomes **That's everyone you asked for.** Talkback reads **Silent**.                                                                                                                                                                                                                                                                                                                                     | "Settings aren't proof. Cuegrade records, then measures every track."                                                     | The real recording is opened; a block lights only if the sound is in the file.                     |
| **50 to 57 s** | Press **Hear it**. Guest is clearly audible. Let it play without talking for three seconds.                                                                                                                                                                                                                                                                                                                                                                                                                                                               | (silence over the sound)                                                                                                  | Actual audio from the recording.                                                                   |
| **57 to 60 s** | Title card: **Cuegrade. Know before you go live.**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | "Cuegrade. Know before you go live."                                                                                      |                                                                                                    |

If you run long, cut shot 4's typing, not the proof.

## The model varies, so plan for two good screens

The AI composes the screen fresh each time. For the first request I saw two different results on real runs, and both are fine for the video:

- **A track grid beside one question**, "Do you still want Guest in your headphones?", with two buttons. This is the one the shot table describes.
- **The blocks themselves carrying the fix**: Guest reads "Won't be recorded", with "Put Guest back" under it, and Talkback offers "Take it off". If you get this one, press **Put Guest back**, then **Take it off**, and say "It found both problems and tells me exactly what it will change."

If a take gives you something odd, press **Close** and ask again. Don't cut between takes inside one shot.

## Optional beat, if you have a second take

Type _undo that_ or press **Undo** after the filters go on. The filters disappear from OBS's Filters window. This shows the change is safe, but it costs about five seconds, so use it only if the first 50 seconds come in under time.

## Submission copy

Check the current rules on the contest site before submitting. Only you submit and post.

**Name:** Cuegrade: know before you go live

**One line:** Say what your OBS recording should contain, and Cuegrade fixes the audio setup, then records and measures the result to prove it.

**Description:** In OBS a guest can sound fine in your headphones and never reach the recording. Cuegrade is a prompt-first screen for that problem. You type what you want, and OpenUI builds the tool for that request: a track grid with the one question that matters, a preview of the exact filters it will add, or a proof screen. You approve one change at a time, it reads the change back from OBS, and Undo puts it back. Level bars show OBS's own meters, so you can see a mute, a filter or a volume change take effect. Then it records a short check and measures every track, so the result is proven by the recording, not by a setting.

**What was tested:** a real OBS Studio 32.1.0 driven through its WebSocket interface; about 95 typed requests against the real model; failures around OBS such as a source removed after the preview, hostile names, a double click and a dropped connection; and ten user personas. **What was not:** a real microphone, other people's scenes and plugins, Windows and macOS, and how much noise the filter removes. These are listed in the README.

**Track:** Application

## Post (X or LinkedIn)

Replace the links once they exist. Tag @openuidev as the rules require.

> In OBS a guest can sound perfect in your headphones and never reach the recording. I built Cuegrade for @openuidev: say what the recording should contain and it fixes the audio setup in real OBS, then records and measures every track to prove it. The screen is generated for each request. Demo and code: [video link] [repo link]

## Before you submit

- [ ] Watch the video once with the sound off: can you follow it from the text alone?
- [ ] Watch it once with your eyes closed: does the narration make sense without the picture?
- [ ] Every claim in the narration and copy is something this file says was tested.
- [ ] The repo link opens without signing in, and the README top section matches the video.
- [ ] No API key, password or personal path is visible in the video or the repo.
- [ ] The video is about one minute, public or unlisted, and the link works while logged out.
- [ ] Submitted before the deadline: **Dec 20, 11:59 PM Pacific**. Aim for several hours earlier.
