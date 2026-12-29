# Saved Video Studio workflows

## Account visibility

The workflow belongs to the account that saved it. Lines loads it from that
account's workflow library and syncs it to the owner's other bridges. A new
account gets no starter, template or prompts. Selecting **Share with everyone**
on a saved workflow explicitly publishes it. Other accounts can then find
that version under **Shared by others**.

While unpublished, the workflow, reusable steps carrying the renderer and
sessions started with the workflow are hidden from machine and session guests.
A private run keeps its original snapshot when
the library entry is renamed, published or deleted. The picker never copies
the workflow inline to someone else's bridge. A legacy client cannot create
another copy by requesting the old starter.

## Start a film

1. Open **New session** on your own machine with a bridge supporting app
   protocol 8 or later. Choose the saved workflow by its current name under
   **Browse all workflows**. The settings button on its card, or Cmd/Ctrl-click
   on the card, adjusts models or effort for this run. Cmd/Ctrl-click on the
   **New session** button opens **Single run** instead.
2. Select one or more formats. Landscape is selected by default.
3. Choose a duration, describe your idea in the composer and send it.
   Attach references if useful. The agent can use them to plan the film.
   The renderer cannot insert attached image or video files directly.

| Format | Preview | Final MP4 |
| --- | --- | --- |
| Landscape | 640 × 360 | 1920 × 1080 |
| Vertical | 360 × 640 | 1080 × 1920 |
| Square | 360 × 360 | 1080 × 1080 |

**Auto** lets the agent choose 15–20 seconds. You can also specify a total
duration in the brief, such as “Make a 12-second film.” A duration selected
in the picker takes priority over the initial brief. Pick any whole number
from 6 to 30 seconds. At either review step, reply “Make it 12 seconds” or
“Use the default duration” to change the current run. A request to hold one
shot for two seconds leaves the overall duration setting alone.

A useful brief names the product action, the audience and any required words.

> Show a developer switching coding models while their workflow stays intact.
> Use dry physical comedy and one long, uncomfortable pause. Make the joke
> readable on mute. End with “Find me at heylines.com.”

## How Lines chooses the three options

The original saved prompt requests **three pitches labeled A, B and C**.
The letters have no assigned themes. The agent invents the titles and stories
from the brief, references, run settings and feedback. It should vary the
action, framing, pacing, sound and payoff across all three.

The shared visual direction is Desk Crew, with expressive cut-paper robots.
The default palette uses charcoal, warm white, sage and pine. The prompt leaves
the setting, cast size, story, wording and ending open. Music is optional.
There is no reserved conductor concept. Effects, synthetic robot sounds and
silence are available too. To influence all three options, say so in the brief.

The owner’s bridge checks up to ten recent eligible Studio sessions in the same
working directory. It supplies outlines of up to three distinct local previews
to help the agent avoid repeating staging, cuts and sound. Outlines omit copy,
brand names, prompts and file paths. **Unselected pitches do not enter this
history.** An idea you passed over can come back. If it does, name what to
avoid when requesting new pitches.

## Choose, revise and download

1. **Choose a concept.** The question below the pitches shows titles from the
   latest complete A/B/C list. If the headings are unclear, it shows generic
   labels. Selecting a card saves the letter. **Request changes** focuses the
   composer so you can ask for new pitches. **Approve concept** starts the
   preview. If a step goal or background work needs confirmation, use **Approve**
   in the stepper.
2. **Review previews.** Play each format and check the framing, text and
   timing. Reply in the composer to revise. The panel lists versions and
   identifies what changed. A new revision clears the previous approval.
3. **Approve & render.** The bridge makes the full-resolution MP4s from the
   latest approved timeline, score and formats without another model call.
   Use **Show files** to reopen a version. Download an individual MP4,
   **Editable source · ZIP** or **Download all · ZIP**. Files and approvals
   stay on the rendering bridge. Download a copy before moving machines.

### What changes on revision

| Feedback | What the bridge does |
| --- | --- |
| “Keep the shots. Fix the closing line.” | Gives the agent the last validated scene for a targeted edit. |
| “Try a fresh direction. Start with the robot in close-up.” | Supplies the previous staging outline as a comparison and asks for a new storyboard. |
| “Use faster cuts and replace the music with paper sounds.” | Checks for changes in timing and sound before encoding. |
| “Let the robot speak into the mic and show the waveform.” | Checks that an audible cue overlaps the speaking pose and the microphone or waveform. |

Similarity to a recent project film triggers advice on the first preview.
A requested fresh direction has a stricter check. The bridge compares subjects,
poses, framing and large movements in order. If at least 75% of the longer
shot sequence matches, it rejects the recut. Identical revisions also fail.
These checks recognize common English requests and compare timeline data.
Review the result yourself for humor, subtlety and clarity.

## Rendering and recovery

- **Retry** after an encoding failure reuses a saved response if it still
  validates. After a rejected revision, Retry sends the reason to the agent.
  A new message asks for a revision. Skipping cannot bypass a missing concept,
  failed preview or required approval.
- The draft parser can repair unquoted English integers from zero through
  ninety-nine in numeric positions, such as `"size": eighty`. The preview
  reports this repair. Captions are unchanged and saved scenes require strict
  JSON. Retry can also recover a score rejected under the former 64-cue limit.
- First use needs network access to fetch a checksum-pinned encoder. A WASM
  fallback is available. The bridge ships the drawing worker, renderer and
  font. Rendering needs no separate browser or system FFmpeg installation.
- The source ZIP contains `scene.json`, the stage, worker, font and rebuild
  instructions. The bridge accepts validated data from the agent and runs
  only the shipped renderer. To rebuild outside Lines, follow `README.txt`
  in that ZIP.

## Timeline and implementation

The renderer samples 12 poses per second. A timeline can contain 1–24 shots
with up to 32 ordered layers each. Keyframes control position, scale and
rotation. The `paper` finish adds grain, layered edges, torn title strips and
jointed robots. Use `act` for gaze, head tilt and expression, `hand` for the
right hand and `prop` for a mug, book or scissors. A `snip` cue closes the
blades. Other sounds include `snap`, `rustle` and `pluck`. The `robot` cue
produces synthetic syllables and drives the talking pose. Put intelligible
dialogue on screen. A Lines and Kubi pairing carries a concept disclosure.

Global `track` times start at the beginning of the film. Times in
`shots[].sounds` start at the cut. Together they allow 640 cues and 120
seconds of audio, counting overlaps separately. Each cue can contain up to
64 sequential notes of at least 0.02 seconds each. Keep the complete JSON
response within 48,000 characters.

- The saved definition supplies the steps and prompts. Only the bridge needs
  the legacy prompt replacements, renderer manifest and scene defaults in
  `server/src/studioCompatibility.ts`. The brief comes from the first user
  message. The preview receives the pitches through `{outputs.pitches}` and the selected letter
  through `packageRun.pitch`.
- `server/src/workflows.ts` adds run inputs, project history and revision
  context. `server/src/studioTimeline.ts` defines the schema, guide and
  comparison checks. `server/src/workflowPackages.ts` validates the preview
  and binds approval to the scene, formats and renderer digest.
- The 1.2.0 renderer preserves earlier timelines and the original seven-scene
  format. The bridge recognizes unedited factory prompts from 1.0.0, 1.0.1
  and 1.1.0 when a step starts. Custom templates and stored definitions stay
  intact. Older approvals cover only instructions their renderer supported.
- See [workflow package steps](workflow-step-lifecycle.md#package-steps) for
  custom packages, permissions and deployment. See [the agent guide](workflow-mcp-tools.md)
  for creating or editing workflows in chat.

Run the following command from the repository root to exercise the approval
gates, recovery, revisions and real renders in all three formats with fixture
agent responses. Ordinary unit runs skip the encoder-dependent tests.

```sh
LINES_TEST_VIDEO=1 node --import tsx --test server/src/workflowPackages.test.ts
```
