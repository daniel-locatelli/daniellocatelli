export type PaginationLink = {
  url: string;
  text?: string;
  srLabel?: string;
};

export type SiteMeta = {
  title: string;
  description?: string;
  coverImage?: string | undefined;
  /**
   * Raster image for og:image/twitter:image. Defaults to the cover, but pages
   * with an SVG cover must pass a raster twin here: social platforms
   * (WhatsApp, Facebook, LinkedIn, X) do not render SVG previews.
   */
  socialImage?: string | undefined;
  coverAlt?: string | undefined;
  articleDate?: string | undefined;
  /** ISO 8601 date of the last content edit (emitted as article:modified_time / dateModified). */
  modifiedDate?: string | undefined;
  slug: string | undefined;
  viewTransition?: boolean;
  /**
   * Locales in which this page actually exists. Used to emit hreflang
   * alternate links. Defaults to all SUPPORTED_LOCALES when omitted, which is
   * correct for the common case where content is translated into every locale.
   * Pages that exist in only some locales should pass the narrowed list to
   * avoid pointing hreflang at non-existent (404) URLs.
   */
  alternateLocales?: readonly string[];
  /**
   * Root-relative path to emit as rel=canonical instead of this page's own path.
   * Used by pages built at two URLs (the hexaplan docs' shared concept pages).
   */
  canonicalPath?: string;
};

/** Webmentions */
export type WebmentionsFeed = {
  type: string;
  name: string;
  children: WebmentionsChildren[];
};

export type WebmentionsCache = {
  lastFetched: string | null;
  children: WebmentionsChildren[];
};

export type WebmentionsChildren = {
  type: string;
  author: Author | null;
  url: string;
  published?: string | null;
  "wm-received": string;
  "wm-id": number;
  "wm-source": string;
  "wm-target": string;
  "wm-protocol": string;
  syndication?: string[] | null;
  content?: Content | null;
  "mention-of": string;
  "wm-property": string;
  "wm-private": boolean;
  rels?: Rels | null;
  name?: string | null;
  photo?: string[] | null;
  summary?: Summary | null;
};

export type Author = {
  type: string;
  name: string;
  photo: string;
  url: string;
};

export type Content = {
  "content-type": string;
  value: string;
  html: string;
  text: string;
};

export type Rels = {
  canonical: string;
};

export type Summary = {
  "content-type": string;
  value: string;
};
