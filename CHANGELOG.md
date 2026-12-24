# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.7.3] - 2026-12-24

### Fixed

- Time spent waiting for a hidden tab no longer uses up a reply capture's time limit (#130). Before,
  a pass could end with a few replies and no scrolling. It now waits up to 10 minutes for the tab,
  then does a full pass. If the tab stays hidden, the pass stops with the reason `hidden-tab`.

## [1.7.2] - 2026-12-24

### Fixed

- Reply capture fills in missing replies from posts X already sent to the page (#129). X refuses
  the lookup it used before, so it now stops asking after three refusals in a row. The final
  message says how many replies have no text because X refused.
- Reply capture in a background tab waits for the tab to come to the front (#130). Before, it
  could count replies X had not drawn yet and stop with nothing captured.

## [1.7.1] - 2026-12-24

### Fixed

- Polls on X's current pages keep their vote total and status (#121). X puts "141 votes" and
  "Final results" outside the list of choices, and draws them a moment after the choices. The
  export now reads the whole poll and waits for that line.
- Link cards on parent and quoted posts show the page's title (#121). When the link was also in
  the post's text, the card showed only a shortened address. The export now opens such a post in
  the hidden frame to read the title. If that fails, the address stays and nothing is reported
  missing.

## [1.7.0] - 2026-12-24

### Added

- Exports can fetch posts X left off the page (#121). X sends only part of a conversation, so a
  reply to a reply lost the earlier posts and a long quote chain stopped short. SourceCapsule now
  opens each missing post on X in a hidden frame of the same tab, reads it, and removes the frame.
  X sees this as a visit from your browser, with your X session if you are signed in. An export
  opens each post at most once, starts no new frame after 60 seconds, and stops after two in a
  row come back empty.
- Polls and link cards on parent and quoted posts are read from the same frame. Before, the
  export could only say that one was there.

### Changed

- The extension's scripts now run in frames on X, and the userscript no longer has `@noframes`.
  In any frame except its own hidden one they do nothing.
- Posts by protected accounts are never copied from the hidden frame. A post X does not show is
  still reported as not fetched, never as deleted.

## [1.6.23] - 2026-12-24

### Fixed

- A quoted post keeps its images and video when X refuses the by-id lookup. SourceCapsule now
  reads them from the data X already sent to the page (#121).

## [1.6.22] - 2026-12-24

### Fixed

- A large video poster no longer spills out of its quote card or the page column. It now scales
  to fit, like images do (#124).

## [1.6.21] - 2026-12-24

### Fixed

- Replies include the conversation above them again. X now refuses the public lookup that used
  to supply parent posts (HTTP 403), so SourceCapsule reads them, and the posts they quote,
  from the data X already sent to the open page. Text, images, videos and full long-form text
  all come through. The page data names a poll or link card without its contents, so a parent
  post with one says so. A post X never sent to the page still ends in a clear note, and so
  does a parent from a protected account, which is never copied into a capsule (#121).
- A refused lookup (HTTP 403) is no longer retried, so exports finish sooner (#121).

## [1.6.20] - 2026-12-24

### Fixed

- AI readers no longer mistake the capture report for the post. A capsule now labels the
  exported text ("Post content by @handle:") and puts it before the capture summary, whose
  "Main text / Captured" row one reader quoted as the tweet. The page also carries the post's
  opening text as its description, and the "could not check whether this post replies to
  another" note moved below the post (#120).

## [1.6.19] - 2026-12-01

### Fixed

- Posts in X's photo and video viewer side panel get the Create AI link control again. They
  are captured as single posts there; thread capture and reply capture stay on the post's
  own page (#118).

## [1.6.18] - 2026-11-27

### Fixed

- A library bundle for a post with no images or video no longer tells the reader that files
  are in a `media/` folder that does not exist; the `.llm.md` and `README.txt` now say there
  is none (#115).
- Links read out of a block's HTML are decoded, so a cashtag source link reads
  `...&src=cashtag_click` instead of `...&amp;src=cashtag_click` in the `.llm.md` (#116).

## [1.6.17] - 2026-11-27

### Fixed

- X Articles export their text again. On the new client the body is several chunks of plain
  HTML with embedded posts between them; each paragraph, heading, list item and image is now
  read in order, and the Article header gets its control back. An embedded post that has not
  loaded yet still counts by its link and is rebuilt from syndication, and one whose post is
  gone on X becomes an "unavailable" note instead of blocking the export (#112).
- Link-preview cards are captured again, with the domain and the real title rather than the
  description (#113).
- A long-form post inside a thread keeps its full text on a direct load. X's large data
  scripts can be seen before their text is complete, so they are read again when they remove
  themselves (#113).

## [1.6.16] - 2026-11-25

### Fixed

- The export control shows up again on X's new web client. X dropped almost every
  `data-testid`, its `<time>` elements and the article `role`, so no post was ever found. The
  selectors now cover the new markup: bare `<article>` posts, the status link as timestamp,
  the `More` header menu, quote cards in an `embedded-tweet-frame`, bare `<video>` players,
  and "Show more" inside the text, which is no longer copied into the post body (#110).
- A post opened directly (not by clicking through X) gets its captured data again. X now
  streams that page's data inside the HTML as scripts that delete themselves, which no
  network tee can see. A document observer reads them, so long-form text, video MP4 links
  and quote refs are recovered on a direct load. Captured bodies in X's new post shape
  (`details`, `media_entities2`, `quoted_tweet_results`, `reply_to_results`) now yield quote
  refs and reply-archive records, and publish times come from the post id (#110).

## [1.6.15] - 2026-10-29

### Fixed

- A quoted post that ends in a link, or in any word without a full stop, no longer reads
  "possibly truncated" and makes the capsule INCOMPLETE. When the quote's own post data from
  X says it is not long-form, its text is taken as whole. Retry recovery could never clear
  the old false flag, because nothing was missing (#107).

## [1.6.14] - 2026-10-19

### Fixed

- Polls survive every post rebuilt from X's public data: deeper quote-chain levels, posts
  above a reply, quote cards that never mounted, and a focused post whose poll scrolled away.
  Each shows its counts, and an open poll says when they were taken (#94).
- A long-form post deeper in a quote chain is flagged as preview-only, and its full text is
  used when X delivered it to the browser. It used to read as complete (#94).
- The share result, an open receipt and `AI_LINK.txt` now state the shared capsule's own
  verdict. They used to say nothing, or "Complete", for a capsule that says INCOMPLETE (#96).
- Every report agrees with its Status line. A truncated main post is listed under "Missing /
  Incomplete Content" and in the manifest, which gains a `completeness` field. A reply's
  context card no longer counts as its main text, as an embedded post, or as a quoted post
  gone on X. Media counters count only media (#97).
- The walk up a conversation no longer stops without a trace. A failed first fetch says the
  conversation could not be checked, a post shown from the reply's slim copy says its media
  is missing, and quote chains inside those posts are followed (#98).
- A post or quote whose cross-check against X failed is named in the capture's notes. It
  used to look fully checked (#99).
- Animated GIFs that scrolled out of the page are recovered like other media (#100).
- **Copy for AI** copies Markdown that stands on its own. It no longer points at `media/` files
  a paste doesn't carry, and once a link exists the copy includes it. The `.md`, HTML and
  manifest now agree on the source-link count (#104).
- A quoted post that is gone on X shows as a "post unavailable" note wherever X's public data
  rebuilds the quote. It used to become an empty card that blocked the export. A nested quote
  or note the page showed is kept when X's public data leaves it out (#102).
- A thread capture that ran out of scroll time while the thread was still going says so: the
  capsule reads INCOMPLETE and numbers posts "Post n of at least N". It used to say "Post n of
  N" and COMPLETE (#101).
- An unattended capture of a post whose author answered commenters no longer warns that only
  the root post was captured. Only posts that follow the root with nobody in between count as
  its thread (#106).
- A video kept as poster plus link is listed once, as a note, not also as a warning (#97).
- An unattended capture that times out can no longer publish a capsule afterwards (#79).
- `npm test` no longer writes fake capture replies into the real native-host log (#105).

## [1.6.13] - 2026-10-19

### Fixed

- The unattended `complete` field and the in-page receipt now give the same verdict as the
  capsule's `Status:` line. Both used to say complete for a capsule holding truncated long-form
  text or a missing quoted post, and the receipt flagged poster-only videos the capsule accepts (#91).
- A reply deeper in a conversation now carries every post above it as context, oldest first,
  up to 8 posts, instead of only the post it answers. Past that, a note links onward to X (#92).
- A reply-context post that could not be fetched no longer renders as "already gone on X"; that
  copy is kept for a real 404 (#25).

## [1.6.12] - 2026-10-18

### Fixed

- A post's own images and link cards render above its quoted post again. Media recovered
  through syndication used to land after the quote card, below the whole quote chain (#88).
- Each quote card shows its time and View on X link right under its author. They used to sit
  in a footer after the nested quotes, so a deep chain ended in a stack of identical links
  (#89).

## [1.6.11] - 2026-10-18

### Fixed

- Quote chains deeper than two levels are followed to the end, up to 8 levels below the main
  post. Each hop costs one syndication request. A chain cut short by the cap or a failed
  request leaves a visible note and the receipt no longer says COMPLETE (#85).

## [1.6.10] - 2026-10-08

### Fixed

- Create AI link no longer aborts with `Invalid file path` when an image is AVIF, BMP, HEIC or
  SVG. AVIF uploads under its own extension; media of a type the share Worker rejects is left
  out and the shared copy lists it as missing, as it does for raw video (#80).

## [1.6.9] - 2026-10-07

Fixes from the 2026-10-07 full-repo review.

### Security

- Share Worker: shared HTML pages allow only the lightbox script, by hash, instead of any
  inline script, and block form submission. The cleanup sweep reads capsule ids only from
  well-formed `_meta.json` keys. Uploads are accepted only while a capsule is still uploading,
  file names are restricted to the media the client writes, bodies stop at the size cap while
  streaming, and uploads are rate limited per capsule. Deployed 2026-10-07.

### Fixed

- The completeness verdict counts a truncated main post as incomplete, and no longer calls a
  caption-less media post incomplete (#56).
- `.llm.md` keeps line breaks inside posts, and post text can no longer open its own heading,
  rule or code fence (#57). Multi-line alt text stays on one line (#62).
- Article export keeps repeated headings and paragraphs (#58).
- The author handle comes from the profile link, not an `@word` in the display name (#59).
- Quote dedupe stays inside one thread post (#65).
- Sharing from the capture receipt keeps the note and tags, re-saves the original library
  folder, and reports a library error apart from the share (#60).
- Unattended capture reports completeness from the copy it uploaded (#61), and no longer warns
  that an Article's conversation never mounted (#64).
- The share link list never drops a live record, and warns when it cannot be saved (#63).
- Reply archive: a failed storage write carries into the next save and is reported (#66); gap
  recovery flags note previews as truncated and records tombstones (#67).
- Native host keeps the capture lock past a request timeout and logs a late link (#69), and
  retries the pipe after losing it (#70). `-Restart` stops only orphaned hosts and the
  default-profile browser.
- Smaller fixes (#68): the CLI works through a junction, `--ping`/`--reload` print allowlisted
  fields, the launcher handles trailing backslashes and bracketed paths, Chrome `-Status` exits
  3 without the occlusion flag, the installer survives a non-ASCII node path, extension proxy
  timeouts reach `ontimeout`, the MV3 build resets on in-app navigation, poll labels drop a
  trailing percentage, library zips carry real timestamps, distinct permalink-less quotes are
  counted separately, and share errors include the Worker's message.

## [1.6.8] - 2026-10-05

### Fixed

- The extension's direct fallback no longer decodes binary media into an unused text copy.
  Videos over ~48 MB take that path, so the copy doubled their memory during export.

## [1.6.7] - 2026-10-05

### Fixed

- The post options button gets a valid font rule. `inherit` inside the `font` shorthand made
  browsers drop the whole declaration.
- Unattended capture no longer warns that a thread was dropped when a single post has replies
  from other accounts. It warns only when the author's own follow-ups were on the page.

## [1.6.6] - 2026-10-05

### Added

- Every capsule states up front whether it is complete. The `.llm.md` opens with a
  `## Completeness` section (`Status: COMPLETE` or `Status: INCOMPLETE` with counts) and asks
  any reader, person or AI, to say so and name what is missing. An incomplete HTML capsule shows
  the same status as a visible banner. Informational lines move from Warnings to a new Notes list.
- `node scripts/sourcecapsule-capture.mjs --reload` reloads the extension after
  `npm run build:extension`, so a rebuilt `dist/` loads without a browser restart.

### Fixed

- Unattended capture works with Windows Smart App Control on. The native host installer used to
  compile an unsigned launcher exe, which Smart App Control blocked every 30 seconds. It now
  registers a two-line `.cmd` that runs the signed `node.exe`, and it removes the old exe.
- The native host installer exits with an error when it runs inside a packaged app's container.
  There its files and registry keys go to a private copy that a normally started browser cannot
  see, and it used to report success anyway.
- The browser launcher no longer relies on `--load-extension` for Google Chrome, which ignores
  the flag since Chrome 137. Its shortcut used to look healthy while Chrome never loaded the
  extension. On Chrome the launcher now asks for a one-time Load unpacked and still passes the
  occlusion flag. It prefers Edge over Chrome, and `-ShowLaunchArgs` prints what it would run.

## [1.6.5] - 2026-10-05

### Fixed

- "Create AI link" on an X Article exports the Article again. When X mounted the article's post
  before its reader, the button landed on that post and published a "thread" of the article's
  images and the author's own replies, with no article text. The Article button now replaces it,
  and any export aimed at the Article's own post runs as an Article.
- Article capsules take their title from the Article title, not the first heading in the body,
  and include the cover image. X moved both outside the reader body.

## [1.6.4] - 2026-10-03

### Changed

- The Recent AI readable links list now treats expired links differently from live ones. Live
  links show "Expires in 6 days · @handle" with Copy link, Open, Copy .md link and Delete.
  Expired links fold into a collapsed "Expired (N)" section that offers the original X post and
  a one-click Remove, because the share server already deleted their content. "Remove all
  expired" clears them in one go.
- Delete on a live link confirms by turning into a red "Confirm delete" button for five seconds.
- Buttons in SourceCapsule dialogs use the page font again. The old `font` shorthand contained
  `inherit`, so browsers dropped the whole declaration.

## [1.6.3] - 2026-10-03

### Fixed

- The browser extension can now open "Recent AI readable links" from its popup, so an AI link
  made in the extension can be deleted. The list was only reachable through a userscript-manager
  menu command, which the extension does not have.
- "Delete link" now asks for a second click instead of a native browser dialog. The dialog
  blocked the whole tab.

## [1.6.2] - 2026-10-03

### Fixed

- Export manifests, including those published in AI links, no longer embed the request URLs
  X's app fetched during the browsing session. They held search terms and other pages the
  reader had visited. The Copy diagnostic bundle still has them.

## [1.6.1] - 2026-10-03

### Fixed

- Using the reply archive no longer breaks the saved library folder: both features now open
  the shared IndexedDB through one opener.
- A reply-archive save never overwrites an archive it failed to read, and a later sighting of a
  reply never erases its captured full text, handle, date, parent or media.
- Creating a share link no longer strips images from the library copy saved alongside it.
- Passive network capture keeps working past 200 responses on a long page session.
- Large media no longer overruns the extension's message size limit.
- Share links no longer carry page debug diagnostics. Local debug embedding is off by default.
- An inlined video is never downgraded to poster-only by the media rescue pass.
- Quoted-post handles are read from X's current GraphQL user shape as well as the old one.
- A reply's context card says the parent could not be fetched on a transient error, and only
  calls it gone on a 404.
- A per-post export of a reply that quotes the focused post keeps its own link and date.
- A second export started while one is running is refused instead of corrupting the first.
- Reply archive CSV cells that begin with a formula character are neutralised.
- Library index entries keep `$` sequences literally.
- Deleting a share link the Worker no longer has removes it from the local list.
- Unattended capture: the host keeps its capture lock until the extension answers, the
  readiness wait counts any conversation response, and the CLI fails fast when the host exits.
- The extension's direct HTTP fallback runs only when the background channel is unavailable,
  and only for GET/HEAD.
- The share Worker serves capsule files with a server-chosen content type and CSP, answers
  malformed paths with 400, and keeps sweeping expired capsules past a bad one.

## [1.6.0] - 2026-09-13

### Changed

- **"Create AI link" is now the default action on every SourceCapsule button**, replacing the
  quick-save to library. Saving to the library moved into the drop-down, where the default
  action used to sit.
- **An AI link now covers a whole thread in one capsule.** On a focused post the default click
  carries the detected thread scope, so a thread publishes as a single capsule
  (`## Full Thread`, `Post n of N`) instead of one link per post to stitch together by hand.
  The scope is re-read at click time, so a post that X had not yet filled out when the button
  rendered is still captured whole.
- **New menu item `Create AI link (full thread)`**, the AI-link twin of `Save full thread`, for
  the case where X's virtualization defeats thread auto-detection entirely.

### Fixed

- **The inline button no longer nudges the timeline down after each post paints.** X's header
  row is 20px tall; the 28px control stretched it to 33px, and because the control mounts a
  beat after the post, every post below it jumped 13px - a fast scroll-and-click landed on the
  wrong post. The control now keeps X's own trick (negative block margins) so its layout height
  matches the row. Measured on the installed build: 0px shift on the timeline and on a focused
  post. ([#6](https://github.com/wolfgang-aura/SourceCapsule/issues/6))
- **A thread export clicked the moment the page loads no longer publishes the root post alone.**
  X paints a status page with the root post by itself and fetches the conversation a beat later;
  the export now waits for it to arrive before scrolling for media. Live-verified: clicked with
  exactly one post in the DOM, the published capsule holds all 8.
- **The export no longer hangs after a successful publish.** `navigator.clipboard.writeText()` can
  stay pending forever when the browser window is not OS-focused, which left the button stuck on
  "Exporting..." and the progress toast claiming to still be publishing a link that already
  existed. The clipboard wait is now bounded and falls through to the selection copy.
- **Unattended CLI capture no longer publishes a thread as its root post alone.** The capture
  window is unfocused by design, and Windows occlusion tracking treats a fully covered window
  like a hidden tab, so X fetched the conversation and then never mounted it. The browser now
  starts with `--disable-features=CalculateNativeWinOcclusion`. Measured on the same thread:
  1 top-level post after 6.9s before, 13 in 1.7s after, and the capsule holds all 8.
  **Re-run `-InstallShortcut -InstallStartup` to put the flag in your existing shortcut**, and
  `-Status` now exits 3 when the running browser is missing it.
  ([#5](https://github.com/wolfgang-aura/SourceCapsule/issues/5))
- **Export titles no longer read `Mark Zuckerberg@finkd (@finkd) on X`.** X does not always put a
  newline between a display name and its handle, and the name parser trusted that split. It now
  slices at the first `@token`, the same way the reply archive already did. Live-verified against
  a published capsule. ([#4](https://github.com/wolfgang-aura/SourceCapsule/issues/4))
- **Post controls no longer sit on top of the post's own text.** On a focused post X's header caret
  mounts after the article, so the control was placed as an absolute overlay and stayed there; it
  now moves into the header as soon as the caret exists.


### Added

- **An unattended capture now says how much of the thread it got.** The JSON carries
  `capturedPosts` and the `conversation` counters the pre-scroll wait recorded, and warns when
  thread scope was requested and one post came back.
- **Unattended capture from the command line (experimental, Windows only).**

  ```powershell
  node scripts\sourcecapsule-capture.mjs --url "https://x.com/handle/status/123" --json
  ```

  captures a post and prints the finished AI readable link as JSON, with no clicks, no
  prompts, and no clipboard use. Only that JSON reaches stdout; progress and diagnostics go
  to stderr, and a failure exits nonzero.

  It reuses the existing capture path instead of adding a second one. The extension opens the
  post in a background window, waits for the passive GraphQL recovery layer, then runs the
  same `share` export a menu click runs. Strict completeness validation stays on. If evidence
  is still missing after every recovery layer and retry, the command fails with `needs_owner`
  and reports what is missing rather than publishing a capsule with dead ends in it.

  Setup is `npm run build:extension` followed by `npm run install:native-host`. The installer
  needs no administrator rights: it registers under `HKCU` only and installs the host into
  `%LOCALAPPDATA%\SourceCapsule\native-host`. Because browsers only ever spawn native
  messaging hosts and cannot be dialed into, the extension holds the port, the host owns a
  Windows named pipe, and the command-line tool connects to that pipe. One host owns the pipe
  at a time, which is also what limits this to one capture at a time.

- **`scripts/start-sourcecapsule-browser.ps1`**, which starts the browser with the extension
  loaded and can install a Desktop, Start Menu, and Startup shortcut for it. `-Status` exits
  nonzero when the running browser is missing the flag, and `-Restart -Verify` repairs the
  bridge and confirms it answers.

### Fixed

- Capsule pages and tombstones no longer send `noarchive` in `X-Robots-Tag`, and the
  tombstone page no longer carries it in `<meta name="robots">`. Several AI browsing tools
  read `noarchive` as "you may not retain this", and refused to fetch the page at all, which
  defeats the purpose of an AI readable link. `noindex, nofollow` still applies.
- The native messaging host no longer outlives the browser that spawned it. The launcher
  never closed the Node process's input when the browser's stream ended, so an orphaned host
  kept the named pipe and later requests hung for their full timeout against a host with no
  extension behind it.
- An unattended strict refusal now reaches the caller as `needs_owner` with the assessment
  counts. The export path was catching that error and turning it into an on-page notice, so
  the command line saw a generic failure with no detail about what was missing.

## [1.5.2] - 2026-08-24

### Changed

- **An expired AI readable link now points back to the original post.** Previously, when a
  shared capsule reached its 1/7/30-day expiry, the Worker deleted everything and answered
  with a bare `410 This SourceCapsule link has expired.` — a recipient had no way to tell
  what the link had ever pointed at. The archived copy is still deleted on schedule, but a
  small record of the post's public X permalink, title, and author handle survives, and the
  expired URL now serves a notice page linking back to the original post. `/c/<id>.md`
  serves the same notice as Markdown, so an agent following a dead link gets a usable
  pointer instead of an error.

  The record holds nothing about who created the link — only a URL that was already public
  on X. It is removed 180 days after expiry, or immediately when the creator deletes the
  link. Capsules created before this release have no stored permalink and expire exactly as
  they did before.

### Fixed

- The daily cleanup job no longer reads every capsule object to check its expiry; it reads
  the expiry from R2 list metadata instead, so sweep cost no longer grows with the number
  of stored capsules.
- `POST /api/capsules/<id>/finalize` now rejects an expired upload session, matching the
  check already applied to file uploads.

## [1.5.1] - 2026-08-18

### Added

- **EN / 中文 language toggle** in the MV3 extension popup. A segmented pill switch in
  the popup footer switches the popup UI and on-page export buttons between English and
  Simplified Chinese. The choice persists across popup opens via `chrome.storage.local`.

## [1.5.0] - 2026-08-18

### Added

- **Reply archive (experimental).** Capture the *replies* to a post — full text, author,
  timestamp, parent id, and media links — and export them as threaded Markdown plus a
  full-text CSV. Found under **Capture replies (experimental)** on any opened post, then
  **Download reply archive**. One click runs all three of X's reply surfaces (Latest, Top,
  Relevant) and merges them; each surface saves before moving on, so an interrupted pass
  keeps everything captured so far.

  Replies accumulate across runs and never shrink: a populated field is never overwritten
  by an empty one and the longer text always wins, so a truncated timeline preview cannot
  clobber full long-form text, and a reply that vanishes from a later surface keeps what
  was already captured. Storage is IndexedDB, because a large archive overruns
  localStorage's quota — and if a write fails, it says so instead of silently losing the run.

  **On completeness.** Measured across two ~600-reply conversations, the archive captured
  100% of the replies X actually delivered to the browser (zero known-but-uncaptured), which
  came to 80–83% of X's public reply counter. The remainder are replies X never served at
  all — deleted, blocked, restricted, or simply never returned by any surface — and they are
  undetectable by construction. Every export therefore reports what it captured, lists any
  reply id it knows about but could not fetch, and refuses to treat X's reply counter as a
  denominator. Coverage is best effort and the receipt says so.

  Reply media is recorded as **links only**, deliberately: downloading media for thousands
  of replies is out of scope for this feature.

### Changed

- **The post menu is shorter.** It had grown to ten items, which buried the common actions;
  it is now six. "Save locally + create AI link" was two actions that are both still listed
  separately, and "Download ZIP (HTML + Markdown)" is the non-Chromium fallback that "Save
  to library" already falls back to on its own. Both remain fully supported by the engine
  and by the extension popup — they are simply no longer separate menu entries. The three
  per-surface reply-capture items became one that runs all three.

### Fixed

- An image recorded by two different capture layers is now one media link. X serves the same
  image with and without a file extension before the query string, so images seen by both the
  DOM and GraphQL layers were being stored, counted, and listed twice — one real archive
  showed 311 image links covering only 162 distinct images. When two URLs name the same
  asset, the full-size rendition wins.
- The capture receipt no longer lists a reply as "uncaptured" when its body is in the same
  file, no longer double-prints the `@` in the archive title, and no longer renders X's HTML
  encoding (`-&gt;`) in reply bodies.
- The root post is no longer archived as a reply to itself.
- A reply archive now creates its store correctly on installs that had already picked a
  library folder. Previously the shared database already existed at an older version, so the
  archive's table was never created and every write failed.
- Reply capture no longer reports "no results" on a healthy conversation just because X had
  not rendered its first reply yet, and no longer stalls a working run in a background tab —
  it pauses only when the tab is hidden *and* nothing has rendered, which is the real failure.

### Documentation

- SECURITY.md now lists every `@connect` host the shipped userscript declares (the
  individual `twimg.com` subdomains, the loopback dev entries, and the
  `sourcecapsule-share.wolfgang-aura.workers.dev` share Worker), and documents the AI
  share upload path in its own "Optional AI share links" section instead of implying that
  no user data ever leaves the browser.

## [1.4.1] - 2026-07-11

### Fixed

- **AI-readable links now include the same captured images and video posters as local library
  exports.** Share-only exports now assign archive media IDs before packaging, instead of
  accidentally relying on a local save to prepare the model first. Media recovery also gets a
  final retry immediately before upload, with X-compatible request fallbacks for the MV3 build.

## [1.4.0] - 2026-07-11

### Added

- The MV3 popup now has a clearer library/capture hierarchy, page-specific readiness status,
  explicit folder-vs-ZIP delivery copy, inline setting-save feedback, accessible switch controls,
  dark mode, and reduced-motion support. In-page export menus now expose proper ARIA menu state,
  keyboard navigation, focus restoration, and live-region progress toasts.
- Syndication quote transforms now create external link-card blocks from URL entities and preserve
  richer DOM-only card metadata and polls recursively, including polls nested inside quoted posts.
- **Strict export mode (on by default).** Every export now runs through a completeness gate
  after all recovery layers finish. If any embedded post would ship without a canonical
  permalink, any quoted post's content couldn't be captured, or any image or video would
  render as an "unavailable" placeholder, the download is blocked with a modal that lists
  exactly what's broken, offers a **Copy diagnostic bundle** button (self-contained JSON
  with URL, verdict, counts, and a media-stripped model skeleton), and requires **Ship it
  anyway** or **Cancel export** to proceed. The pref is user-toggleable via the
  Tampermonkey/Violentmonkey menu and the MV3 extension popup.
- **Passive GraphQL quoted-post ref capture.** The network-capture layer now also harvests
  `<parentId, quotedId, quotedHandle>` triples from every TweetDetail /
  TweetResultByRestId response X's own web app downloads. When the DOM later strips a
  quote's `/status/` anchor (routine after virtualization), the exporter reconstructs the
  permalink locally, without a syndication round-trip.
- **Position-based quote-source recovery** that walks thread markers and pairs each
  segment's unresolved quote with the corresponding captured ref, closing the
  handle-collision edge case that broke the pool-based syndication matcher.
- **Thread-menu escape hatch.** Every focused-post button (any URL ending in
  `/status/{id}`) now exposes **Save full thread** in its drop-down menu, regardless of
  whether auto-detection recognized the thread. Choosing it forces a full-column scroll
  so late-loading same-author replies are always captured.
- **Strict-gate auto-repair round.** When the completeness gate finds blockers, the
  exporter now retries each through the layer that owns it - re-checking passively
  captured quote refs, re-running the pool-based quote permalink matcher, re-fetching
  dead quote cards from syndication, and re-running the media rescue pass - after a
  short pause, and only shows the blocking modal if the export is still incomplete.
  Most transient failures (rate limits, dropped connections) now self-heal without the
  user seeing anything.
- **"Retry recovery" button in the strict-gate modal.** When the modal does appear, one
  click re-runs the full repair round in place: if everything recovers, the export
  proceeds immediately; otherwise the blocker list updates to show exactly what is
  still broken. No more cancel-and-restart just to retry a flaky connection.
- **Single-post syndication media check.** Focused single-post exports get the same
  authoritative syndication media/link diff that thread posts already got. Previously a
  lazily-lost image on a single post produced no model block at all, making the miss
  invisible even to the strict gate.
- **Syndication fetch retries.** `cdn.syndication.twimg.com` fetches (the backbone of all
  quote recovery and thread media recovery) now retry transient failures with backoff;
  404 (deleted/protected) stops immediately. Previously a single dropped request silently
  degraded a quote card to its DOM scrape.
- **Honest tombstone notes.** A quoted post that is already gone on X itself (deleted,
  banned/suspended, or restricted account — X's "This Post is unavailable" box) is now
  captured as an explicit "Quoted post unavailable on X" note in the HTML, the `.llm.md`,
  the manifest (`quoteTombstones` count + warning), and the capture receipt ("Quoted
  posts gone on X" row) — instead of being silently omitted while the receipt claimed
  Complete. Intentionally never a strict-gate blocker: there is nothing to capture.
- **Reply context (pref, default on).** When the exported post is a reply, the post it
  answers is fetched from syndication and prepended as a labelled "In reply to" card in
  the HTML and as "Reply Context Post 1" in the `.llm.md` — a reply archived alone often
  loses its meaning. A parent that is itself gone on X gets an honest "Replied-to post
  unavailable on X" note (never a blocker); a parent already captured inside a
  same-author thread export is never duplicated. Toggleable via the userscript-manager
  menu ("Reply context") and the extension popup ("Include reply context").
- **Parallel media downloads.** The main inline pass now fetches up to 3 media items at
  once (`CONFIG.mediaFetchConcurrency`), cutting big-thread export time roughly 3x. The
  rescue and repair passes intentionally stay sequential — they retry failures, where
  gentler pacing is what makes retries succeed.
- **Link-card thumbnails.** External-link preview cards now embed their preview image
  (X's `card_img`) in the offline HTML. Strictly decorative: a failed thumbnail renders
  nothing (no placeholder), never counts as missing media, and never gates the export.
- **Per-export syndication cache.** Successful `tweet-result` payloads are reused across
  all recovery layers within one export (pool recovery, quote/thread/focused enrichment,
  reply context), removing duplicate network round-trips. Failures are never cached, so
  the auto-repair round and the modal's Retry recovery always get a fresh attempt.

### Changed

- Passive GraphQL capture now accepts bodies up to 6 MB, records any remaining truncation in the
  diagnostic bundle, and hashes the complete bounded body for duplicate suppression instead of
  comparing only the first/last 80 characters.
- Quote-card detection tolerates X omitting `tabindex="0"` from its clickable wrapper while keeping
  author/text guards that exclude ordinary external-link cards.
- Unmatched video candidates are no longer paired to video blocks by bitrate-sorted array index.
  Keyless fallback is allowed only when one unresolved block and one logical media ID remain.
- Quoted posts without a resolvable canonical permalink link to the author's X profile
  (`https://x.com/{handle}`) instead of showing a "Source URL unavailable" notice; the
  underlying `data-xa-source-fallback="author-profile"` attribute lets tooling and future
  strict-mode rules distinguish the fallback from the exact-match case.
- `enrichThreadViaSyndication` now uses each thread post's own `quoted_tweet` payload to
  patch missing quote source URLs AND rebuild the card from authoritative data - saving
  one syndication round-trip per quote.
- Per-post control cache key reflects the rendered menu array (thread vs post) so
  extension reloads pick up new menu items without a full tab reload.
- The MV3 popup exposes the **Strict export (block incomplete)** toggle alongside layout
  and floating-button preferences.
- All release surfaces now report version `1.4.0` consistently.

### Fixed

- Quote-only GraphQL responses now pass through both userscript and MV3 MAIN-world bridge filters;
  previously passive quote-ref recovery silently ignored ordinary text-only quotes unless the same
  response also contained video or long-form Note data.
- Long X Articles now scroll from the top and merge progressively harvested ownerless body images
  back into reading order, so images virtualized away before final extraction are not silently lost.
- A quote card that never mounted in the DOM is rebuilt from the parent post's authoritative
  `quoted_tweet` payload; the absence can no longer evade the strict completeness gate.
- Syndication quote upgrades retain DOM-captured polls and rich link-card thumbnails instead of
  replacing them with the public endpoint's narrower text/media representation.
- Image fetches validate content type and file signatures. HTTP-200 HTML/JSON error pages now fall
  through to size variants or become honest missing-media blockers instead of false successes.
- Paired HTML + Markdown downloads now arrive in one clearly labelled ZIP instead of two loose
  sibling downloads, and the Markdown records where its HTML companion is packaged.
- Media references in ordinary post Markdown now correctly say `Attached to: main post` instead of
  incorrectly calling every root document an Article.
- Share Worker now sets `Content-Length` on GET and HEAD responses (R2's
  `writeHttpMetadata` omits it), so Slack, Discord, and Twitter link-preview crawlers
  can size and render shared images and content.
- Three-layer quote-source recovery (captured refs, syndication pool, per-thread-post
  syndication) eliminates the "Alex Prompter" regression where thread exports shipped
  quote cards with dead `Source URL unavailable` notices instead of working permalinks.
- Media fetches stop retrying a URL that returned HTTP 404 (authoritative miss) so the
  next size-variant candidate runs immediately, and rate-limited (HTTP 429) fetches back
  off substantially longer before retrying.
- Video poster stills now get the same lower-resolution fallback candidates as photos
  (`ext_tw_video_thumb` / `amplify_video_thumb` / `tweet_video_thumb` paths).
- A quote card rebuilt from a syndication payload missing `id_str` no longer overwrites
  a verified permalink with a malformed one.
- The media rescue pass now retries avatars that were never attempted (e.g. on quote
  cards rebuilt after the main inline pass), not only ones whose first fetch failed.
- A video whose player was still booting at capture time (no poster, no URL in the DOM
  yet) is now healed in place with the post's syndication data instead of exporting a
  dead "Video unavailable" card next to a recovered duplicate.

## [1.3.0] - 2026-07-07

### Added

- Persistent capture receipts with post, poll, image, video, poster, incomplete-media, and
  recovered long-form Note counts, plus expandable diagnostics and post-save AI actions.
- Poll capture before and after voting, including choices, percentages, vote totals, and status
  when X exposes them. Polls are preserved in HTML, Markdown, and the structured manifest.
- A Manifest V3 toolbar popup for library layout, Full/Lean contents, floating-button visibility,
  and export-folder controls.
- A static MAIN-world extension bridge for reliable passive GraphQL capture.
- A hosted-capsule install call-to-action that is excluded from local archives.
- A production Chrome Web Store package build with automated manifest, host, bridge, popup, and
  file-set checks.

### Changed

- The focused root of a detected same-author thread is labelled **Save thread** and quick-saves the
  full thread; continuation and reply controls remain **Save post** and capture one post only.
- Post, thread, and Article exports now use accurate content headings and receipt labels.
- All release surfaces now report version `1.3.0` consistently.

### Fixed

- Extension sharing now permits the configured production Cloudflare Worker host.
- Brave and Chromium environments without a usable folder picker fall back cleanly to a ZIP
  instead of blocking library saves.
- Extension media capture retries through a host-bounded direct request when its service-worker
  request bridge fails, preventing otherwise valid images and videos from becoming all-missing
  archives.
- Long capture receipts are constrained and scrollable, and completed exports clear stale progress
  toasts.
- Post-vote polls are detected even when X removes the pre-vote radio-group markup.

### Security

- Production extension packages exclude localhost and obsolete development share hosts.
- Extension request and page-bridge payloads use explicit host allowlists, size limits, schema
  validation, and duplicate suppression.

## [1.2.2] - 2026-07-06

### Fixed

- Thread exports no longer treat same-author posts from X's **Discover more** recommendation
  section as thread continuations or download their unrelated media.
- Parent post IDs are now read outside embedded quote cards, preventing a quote permalink from
  corrupting thread ordering and media attribution.

## [1.2.0] - 2026-07-02

### Added

- One-click library save, with full same-author thread capture enabled by default on status pages.
- Explicit thread boundaries and best-effort completeness metadata in HTML, Markdown, and manifest.
- Optional “saved because” note and tags, plus a root `_sourcecapsule-index.md` updated on save.
- Copy-clean-Markdown action for pasting context directly into an agent or LLM.
- Combined **Save locally + share with AI** action; it captures once, saves the library copy first,
  then publishes and copies the expiring link. A failed upload leaves the local copy intact.
- Expiring “Share with AI” links with 1, 7, or 30 day expiry, clean HTML/Markdown endpoints,
  manifest, and real image/poster files. The deployable Cloudflare Worker + R2 service is included.
- Experimental Manifest V3 Chrome extension package generated from the userscript source of truth.

### Changed

- The primary inline control now saves immediately; secondary export choices live under `...`.
- Thread capture performs a progressive top-to-bottom scan before building the model.
- Shared capsules exclude raw video and enforce a 25 MB upload cap.

### Security

- Sharing is explicit, time-limited, and uses high-entropy capsule IDs.
- Shared responses use no-index and restrictive content-security headers.
- The Worker validates upload paths, expiry choices, and deletion/finalization tokens.

## [1.1.0] - 2026-06-28

### Added

- **Save to library.** A new primary export option that writes each export into an organized,
  per-post folder (`<root>/<date>/<handle>-<id>/`) containing `post.html` (full mode),
  `post.llm.md`, a `media/` folder, and a `README.txt`. You pick the root folder once (remembered
  via IndexedDB) and exports drop in automatically — so an agent can be pointed at a date folder to
  summarize a day's exports. Uses the File System Access API on desktop Chromium (Chrome, Edge,
  Opera, Vivaldi, Arc); **other browsers (Brave, Firefox, Safari, mobile) get a single `.zip`**
  with the same per-post layout via a built-in store-only zip writer.
- **LLM bundle media as real files.** In Save to library, images and **video poster stills** are
  written next to the Markdown as actual files, and the `.llm.md` references them with relative
  `![](media/…)` embeds. Raw video bytes are deliberately excluded (an LLM can't watch video), so
  the bundle stays small while remaining viewable by an agent.
- **`## What This File Is` header in `.llm.md`.** Every Markdown companion now states up front what
  it does and does not contain, and points at exactly where the media lives (bundle `media/` files,
  the named companion `.html`, or "not saved" for Markdown-only).
- **Library settings in the userscript-manager menu.** Toggle Layout (`by date` / `flat`),
  Contents (`full` / `lean`), and the page-level **Floating button** (now **off by default** —
  the inline per-post / article-header buttons are the primary entry point), or change the export
  folder — no in-app settings panel.
- **Author fallback from the source URL.** When author metadata can't be read from the page, the
  Markdown derives the `@handle` from the post/article URL (flagged as derived).

### Fixed

- **`.llm.md` no longer references a nonexistent `archive.html`.** The companion now names the real
  sibling file (or states honestly that Markdown-only / bundle exports keep no embedded bytes),
  instead of pointing readers at a file that was never written.
- **No more double-numbered list items ("1. 2. …").** When X fragments a manually-numbered article
  list around an embedded post, each piece is a single-item ordered list whose text already carries
  the author's number (sometimes bolded, e.g. `<strong>2. …`). The HTML and Markdown renderers now
  detect a self-numbered item and keep the author's number instead of adding their own marker.
- **Bulleted article lists are no longer turned into numbered lists.** List-type detection tested
  `/ordered/` before `/unordered/`, and "ordered" is a substring of "un​ordered" — so every
  bulleted list (X labels them `unordered` / "Bulleted list") was mis-classified as numbered.
  Detection now checks unordered first and anchors "ordered" on a word boundary.

## [1.0.0] - 2026-06-27

First public release.

### Added

- **Per-post Export buttons.** On status pages, every top-level post now carries its own
  Export control, so you pick exactly which post to export instead of relying on one
  page-level button (no more accidentally exporting the wrong tweet). The button is placed
  **inline in the post header, beside X's "..." menu / Subscribe** (falling back to a
  hover-reveal overlay if that anchor isn't found). Article pages get the same inline
  **"Export article"** button in their header for a consistent, in-context export. The
  page-level draggable floating control remains as the always-available fallback. Toggle
  with `CONFIG.perPostButtons`.
- **Choose your output: HTML, Markdown, or both.** Every Export control now opens a small
  menu offering `HTML + Markdown` (default), `HTML only`, or `Markdown only`, instead of
  always downloading both files.
- **Draggable floating control.** The page-level Export button now defaults to a spot clear of
  X's bottom-right Grok/Messages cluster, can be **dragged anywhere**, and remembers its
  position across reloads. The label also self-corrects to "Export article" if X's article
  reader finishes loading after the button was first shown.
- **Honest truncation flag for long-form embedded posts.** X's public syndication endpoint
  only returns a preview for long-form ("note") posts, not the full text. The export now
  detects this for certain (via the `note_tweet` signal) and clearly marks such quotes as
  truncated — a visible notice with a "Read the full post on X" link in the HTML, and a
  `Text status: truncated (long-form post)` line in the Markdown — instead of silently
  presenting the preview as the whole post.

### Fixed

- **Double-escaped entities in embedded-post text.** Tweet text from syndication is already
  HTML-encoded by X (`&amp;`, `&lt;`, `&gt;`); it was being escaped again, so an `&` showed
  as the literal `&amp;` in the archive. It's now decoded before re-escaping.

### Security

- **Link-scheme allowlist for exported files (`safeUrl`).** Every URL that becomes an
  `href` in the exported HTML is now restricted to `http(s)`/`mailto`. This neutralizes
  `javascript:`/`data:`/`vbscript:` links that could otherwise survive HTML-escaping and
  execute when the archive is opened from `file://`. Covered by a unit test.
- **Bounded privileged media fetch.** `GM_xmlhttpRequest` byte fetches are now restricted
  in code to `*.twimg.com` hosts (in addition to the `@connect` grants), so a crafted
  media URL in a post cannot direct the privileged fetch at an arbitrary origin.
- **Tightened network-capture messaging.** The page-context capture bridge now posts to
  `location.origin` (not `*`), and the receiver verifies message origin, same-window
  source, and the payload tag before processing.

## [0.x] - Pre-release development

Private iterative development before the first public release. Built the core export engine
(privileged media fetch -> base64 inlining -> self-contained HTML), syndication-based
rebuilding of embedded/quoted posts, audited best-effort video preservation, structured
missing/incomplete-media reporting, and the LLM Markdown (`.llm.md`) companion.
