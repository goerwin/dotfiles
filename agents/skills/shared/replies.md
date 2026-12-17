## Replies

Replies to PR feedback wait in `.task/replies.md` until they're published:
address drafts them, and publish-feedback sends them. Each reply is one
section:

~~~md
### R1: src/menu.tsx:95

https://github.com/acme/app/pull/42#discussion_r1234567
thread: PRRT_kwDOAbc123
tag: applied
status: drafted

Fixed, the playground had the same issue so it switches rows too.
~~~

- The heading holds a unique ID and the thread's `path:line`, or `summary` or
  `comment` for a review summary or top-level comment.
- The link is the comment the reply answers. `thread` is the review thread's
  ID; summaries and top-level comments have none.
- `tag` is `applied`, `pushed back`, or `question`.
- `status` is `drafted` until it's sent, then `sent` with a `url` line holding
  the posted reply's link, or `dropped` with a `note` line saying why. Never
  delete a reply.
- The text goes out word for word. Never copy the reviewer's text here.
