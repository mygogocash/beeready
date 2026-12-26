export interface Env {
	/** Private bucket: media/ (videos and covers), schedule.json, state.json. */
	SOCIAL: R2Bucket;
	/** This Worker's own address, where Instagram downloads the videos. */
	PUBLIC_URL: string;
	/** The only Instagram account this Worker may post to. */
	IG_USERNAME: string;
	/** Secret: a never-expiring system user token of the business that owns the account. Absent = posting is off. */
	IG_TOKEN?: string;
}
