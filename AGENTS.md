<!-- LOVABLE:BEGIN -->

> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.

<!-- LOVABLE:END -->

- Image/song tools are fully client-side (object URLs, Web Audio, and FFmpeg WASM); no backend needed.
- Picture percentages use decoded natural dimensions through a pure sizing helper; preview and PNG export share the result to avoid downscaling uploads.
- Live takes use MediaRecorder on the post-effects Web Audio destination; keep this optional real-time recorder separate from direct static exports so slider performances are captured without changing export behavior.
- Resume live recording playback without seeking so the user's selected song position survives the countdown.
- Keep bass boost settings shared between the post-mix Web Audio low shelf and the FFmpeg export filter so playback, live recordings, and MP3 downloads use the same gain and cutoff.
- Keep the public leaderboard in its own file route with Query-backed loading so navigation and publishing links resolve to the same page.
- Mount the shared frame and community auth provider in the root layout, keeping navigation sticky and stickers outside the content so every page exposes both menus without covering controls.
- Load public leaderboard rows through the server Query loader and overlay signed-in voting/ownership through a user-keyed browser query; this keeps SSR public and personal votes isolated.
- Leaderboard search combines database typo matching with Gemini Embedding 2 at its native dimension; store published-track vectors in a service-only index and return bounded public results, never private audio.
- Keep submitted leaderboard search in URL state and Query keys; overlay personal votes by returned track IDs so filtered results retain the same order and ownership controls.
- Bratify stays fully client-side: decode the song once, analyse only the selected clip window, and paint preview and export frames with the same `paintBratFrame` so the MP4 matches the canvas.
- Time brat flashes with `analyzeVocals` (vocal-band phrases plus word attacks) and keep `fallbackCues` on detected beats for instrumentals; the AI listener sends the selected clip (16 kHz mono WAV, base64) to the gateway so the model hears the singer and auto-times the words, with the on-device detector as the fallback.
- Cache the encoded AI clip per song/start/length and keep one in-flight AI request per song, clip and lyrics key so re-clipping and typing never double-charge or fight over the cue list.
