# Cuegrade

**Know who's on the recording.** Say who should be heard. Cuegrade checks your OBS setup, makes the fix you approve, then records a short check and measures every track to prove it.

In OBS, a guest can sound perfect in your headphones and never reach the recording. The settings that decide this are spread across mute, monitoring and recording tracks, so you usually find out afterwards.

Cuegrade also does the sound work you would otherwise click through OBS to do. Type "remove the background noise from my mic" or "duck the music under my voice", see the exact change, press one button, and watch the level bars react.

## Try it without OBS

Needs Node 22 or newer, and pnpm.

```bash
pnpm install
```

```bash
pnpm build
```

```bash
pnpm start
```

Open http://127.0.0.1:4310 and pick **An interview** or **A game stream**.

## Use it with your OBS

1. In OBS, open **Tools → WebSocket Server Settings**, turn the server on and copy the password.
2. Choose **Connect OBS** and paste it. It stays in this browser tab's memory and is never saved.
3. Say what you want, for example "Record me and my guest, but not the producer" or "get rid of the hiss on my mic".
4. Read what will change, then press the one button. The exact OBS change is written next to it, it is read back from OBS afterwards, and you can undo it. Choices such as how strong a filter is stay folded behind **Adjust**.
5. Watch the bars on each block. They are OBS's own level meters, so a mute, a filter or a volume change shows as it happens. When OBS sends no readings, nothing is drawn.
6. Choose **Record a check**. Each source is heard alone while OBS records.
7. Open the file OBS saved. A block lights up only if the recording has that sound.

After a check you can also level a quiet mic or change its tone, hear it, then record again to compare.

Can't connect? Import a scene collection, or check a recording you already made.

### Try it on your own OBS in five minutes

1. Start OBS with your usual profile. Don't be streaming or recording.
2. Turn on the WebSocket server (Tools → WebSocket Server Settings, port 4455) and note the password.
3. Run `pnpm start`, open http://127.0.0.1:4310, choose **Connect OBS** and paste the password.
4. Say "remove the background noise from my mic". Press the button. In OBS, open the source's Filters and you will see a filter named "Cuegrade noise removal".
5. Speak, or play something, and watch the bars. Press **Undo** and the filter is removed again.
6. For proof rather than a look, choose **Record a check**, then open the file OBS saved.

Your own filters are never deleted. If a source already has one of the same kind, Cuegrade adjusts that one and switches it off on undo rather than removing it.

## What you can ask for

| In words                                     | What OBS gets                                    |
| -------------------------------------------- | ------------------------------------------------ |
| Who is on the recording, and on which tracks | Mute, monitoring and track settings              |
| Remove noise, gate, expand, compress, limit  | OBS's own filters, light, medium or strong       |
| Duck the music under a voice                 | A compressor on the music, keyed to that voice   |
| Louder or quieter, set a volume in dB        | The source's volume, kept between −60 and +20 dB |
| Mute, unmute, left or right, delay in ms     | The source's own settings                        |
| Warmer, brighter, less muddy                 | A three-band equalizer                           |

Things OBS can't do are said plainly and left alone: reverb and echo (OBS has no filter for them), editing, video, switching scenes, and starting a stream or a recording. Cuegrade never starts a stream.

## Where OpenUI comes in

You type into one box. The model answers with a short [OpenUI Lang](https://www.openui.com) program, and the official renderer draws it inside the picture: the reason a guest is missing with a fix, a level slider, a tone control, or a grid of tracks.

- **The model picks controls and starting values.** It never supplies a measurement or a verdict, and can't change OBS. You press the button.
- **Every program is checked** for sources that don't exist, contradictions and out-of-range values. A bad one gets one repair attempt.
- **Without a model**, simple rules match your words instead, and the app says so.

To turn on live generation, copy `.env.example` to `.env.local`, add a key from https://console.thesys.dev/keys and name a model, for example `CUEGRADE_MODEL=anthropic/claude-sonnet-5.5`. The last `CUEGRADE_MODEL` line in the file wins.

## What has been tested, and what hasn't

Tested against a real OBS Studio 32.1.0 (a disposable copy with its own profile), driven through the real WebSocket interface, with recorded test audio:

- Every filter and setting above is written, read back from OBS and undone exactly.
- About 95 typed requests were run against the real model and the real OBS: ordinary asks, slang, typos, other languages, very long rambling, markup, prompt-injection attempts, absurd values, and requests OBS can't do. With Sonnet 5.5, 93 of 94 passed on the last full run, and the one miss was my own check being too strict.
- Things going wrong around OBS: a source removed or renamed after the preview, hostile source names, pressing Apply twice, a recording already running, a person's own filter, thirty extra sources, and a dropped connection.
- Ten personas (a church, a musician, a podcast studio, a first-timer and others) set up their own sources and used the app the way they would.
- The level bars are checked against OBS's own meter while real sound plays: a 20 dB cut reads as 20 dB on OBS's meter and shrinks the bars, and a muted source goes flat.

Not tested, so don't assume it:

- A real microphone, a real audio device, or someone else's scenes and plugins. The test sources play recorded files.
- How many decibels of noise the noise filter actually removes from a recording. Cuegrade sets the filter and shows the level; it doesn't claim a number.
- Windows and macOS. Everything above ran on Linux.

## Privacy and safety

- The page talks to OBS on your own computer, straight from the browser. It accepts no other address and never starts a stream.
- Recordings are measured in the browser and never uploaded. Listening copies stay in this browser until you delete them.
- If OBS changed since a fix was prepared, the fix is refused. Every write is read back from OBS.
- It stops only a recording it started, and it won't change anything while OBS is recording.
- It can't delete a source, change a device, or touch scenes. One write holds at most 64 changes, so it stays small enough to read back and undo.
- For your own setup, the app asks before sending anything to the model, and source names are replaced with "Source 1", "Source 2" unless you choose otherwise.

## Tests

```bash
pnpm test
```

```bash
pnpm build && pnpm test:e2e
```

Browser tests need Google Chrome.

The live tests drive a disposable copy of OBS, never your own. It needs Ubuntu and `bubblewrap`, and listens on port 4466 instead of OBS's usual 4455.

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

## Credits

Sample voices were made with [Piper](https://github.com/OHF-Voice/piper1-gpl) using the `en_US-libritts_r-medium` voice, trained on [LibriTTS-R](https://www.openslr.org/141/) (CC BY 4.0). They are synthetic. Sample music and game sound are generated by the scripts in `scripts/fixtures`. Recordings are read with [Mediabunny](https://mediabunny.dev). The typeface is [Archivo](https://fonts.google.com/specimen/Archivo). Cuegrade isn't affiliated with the OBS Project.

Code is under the [MIT licence](LICENSE).
