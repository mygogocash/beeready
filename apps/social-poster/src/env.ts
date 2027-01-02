export interface Env {
	/** Private bucket: media/ (videos and covers), schedule.json, state.json. */
	SOCIAL: R2Bucket;
	/** This Worker's own address, where Instagram downloads the videos. */
	PUBLIC_URL: string;
	/** The only Instagram account this Worker may post to. */
	IG_USERNAME: string;
	/** Secret: a never-expiring system user token of the business that owns the account. Absent = posting is off. */
	IG_TOKEN?: string;
	/** Name of the Facebook Page to schedule on (any part of its name, if it matches one Page). */
	FB_PAGE_NAME: string;
	/** Optional exact Facebook Page ID to match instead of FB_PAGE_NAME. */
	FB_PAGE_ID?: string;
	/** Secret: a system user token with pages_show_list, pages_read_engagement and pages_manage_posts. Absent = Facebook is off. */
	FB_TOKEN?: string;
	/** Secret: a separate system user token that can only READ numbers and comments (read_insights, pages_read_engagement, pages_read_user_content, instagram_manage_insights, instagram_manage_comments). Absent = no numbers job. */
	META_READ_TOKEN?: string;
	/** Secret: Bearer token required by GET /status. Absent = /status fails closed (404). */
	STATUS_TOKEN?: string;
	/** Secret: optional HMAC-SHA-256 key for expiring /media/* URLs (?exp=&sig=). Absent = unsigned URLs allowed. */
	MEDIA_SIGNING_SECRET?: string;
	/** Secret: optional Meta App Secret used to attach HMAC-SHA-256 appsecret_proof on Graph API calls. */
	META_APP_SECRET?: string;
}
