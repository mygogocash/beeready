# Social poster

A small Cloudflare Worker (`beeready-social`) that publishes scheduled reels and picture sets to BeeReady's own Instagram account through Meta's official [content publishing API](https://developers.facebook.com/docs/instagram-platform/content-publishing). It is separate from the app: no user data, no app binding.

## How it works

Every 5 minutes the Worker reads `schedule.json` from its private R2 bucket `beeready-social`.

- **20 minutes before a reel's time** it gives Instagram the video, cover and caption, or the pictures and then the post that joins them. Nobody can see this upload.
- **At the time** it publishes that upload, then reads the live reel back and compares the caption.
- **Never twice:** one upload can only be published once, and after a publish call the Worker never makes another upload for that post.
- **Late:** a post that is still not out 2 hours after its time is marked `missed`, not posted at an odd hour.
- **Test:** when nothing is due, it test-uploads future files one by one (never published), so a file Instagram refuses shows up days before.
- **One account only:** it posts only to `IG_USERNAME`, and only if the token has access to that account.

`GET /status` shows the result per post. The bucket is private; the Worker serves only `media/` files, by random name, because Instagram downloads the video from a web address.

## Setup (once)

1. `cf r2 buckets create --name beeready-social --location-hint apac`, then `bun run deploy:prod`. Without a token the Worker posts nothing.
2. In [Meta for Developers](https://developers.facebook.com/apps), the account owner creates an app with the use case **Manage messaging & content on Instagram** and connects the business portfolio that owns the Instagram account. New apps use Meta's [Unified login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started). An app that serves only your own account needs no App Review.
3. In [Business settings](https://business.facebook.com/latest/settings/system_users), the owner adds a system user, assigns it the app and the Instagram account (content only), and generates a token: expiration **Never**, permissions `instagram_basic` and `instagram_content_publish` only.
4. The owner saves the token as the secret `IG_TOKEN` on the Worker (Cloudflare dashboard > Workers > `beeready-social` > Settings > Variables and Secrets). It is never committed. To revoke it, remove the system user's tokens in Business settings.

## Add posts

Upload each video and cover as `media/<random>-<date>.mp4` / `.jpg`, then replace `schedule.json`: a list of `{ id, at, video, cover, caption }` (see `Reel` in `src/poster.ts`; `at` carries `+07:00`). For several pictures in one post, upload each as `media/<random>-<name>.jpg` (JPEG, all the same shape) and use `{ id, at, images: [first, second], caption }` with an `id` no reel uses, such as `2026-12-29-trick`. Keep `state.json`: it records what is already posted. To stop everything, delete `IG_TOKEN`; to stop one post, remove it from `schedule.json`.

Captions must not contain a web address, and the videos and captions stay out of this public repository.

## Facebook (pictures and reels)

A second secret, `FB_TOKEN` (system user token with `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`), lets the Worker schedule posts on the one Page whose name contains `FB_PAGE_NAME`. Meta publishes them by itself, so they are scheduled up to 25 days ahead.

- Pictures: an entry `{ id, at, images, caption, target: "facebook" }` (one picture or several, the same R2 keys as Instagram).
- Reels: an entry `{ id, at, video, cover, caption, target: "facebook" }`. The Worker gives Meta the video's address, waits until Meta has it, schedules the reel with the AI label, then sets our own cover. One reel moves per run.
- Before the first real post of each kind the Worker proves itself once: pictures with a far-off post that is deleted at once, reels with a draft reel (never shown) that is deleted. The result is in `/status` (`facebook.selfTest`, `facebook.reelTest`).
- After a Facebook error it leaves Facebook alone for 30 minutes; `/status` also shows a read-only `instagramCheck` every 30 minutes.
