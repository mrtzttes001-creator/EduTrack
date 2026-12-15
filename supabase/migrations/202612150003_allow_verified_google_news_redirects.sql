-- Google News RSS is used only as a transport/index for verified official-source
-- results. The collector checks the RSS <source url> against the allowlist before
-- submitting a link. The Edge Function independently validates the source key,
-- official source page, and Google News article-link path.
alter table public.school_news
  drop constraint if exists school_news_article_url_check;

alter table public.school_news
  add constraint school_news_article_url_check
  check (
    article_url ~ '^https://(moehrd\.gov\.jo|petra\.gov\.jo)/'
    or article_url ~ '^https://news\.google\.com/rss/articles/'
  );
