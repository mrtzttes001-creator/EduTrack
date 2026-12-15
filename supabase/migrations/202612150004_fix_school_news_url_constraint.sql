alter table public.school_news
  drop constraint if exists school_news_article_url_check;

alter table public.school_news
  add constraint school_news_article_url_check
  check (
    article_url ~ '^https://(moehrd\.gov\.jo|petra\.gov\.jo)/'
    or article_url ~ '^https://news\.google\.com/rss/articles/'
  );
