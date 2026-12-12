## Findings format

Start with a short assessment, then every area you checked with its finding
IDs, or "clean":

~~~md
## Areas reviewed

- Bugs: F1
- Design: F2, F3
- Duplication: clean
~~~

Then one section per finding:

~~~md
### F1: Short title

`path/to/file.ts:42-48` · Bugs · severity

Evidence or failure scenario, then a brief root-cause fix.
~~~

IDs are unique (F1, F2, …). The location is `path:line`, `path:start-end`,
`task.md#Section`, or `general`. With no findings, still list the areas,
then write "No actionable findings." End with a `## Checks` section: the
checks you ran and any verification limits. Don't pad.
