# @lyteboat/datasource-sql

Lyteboat's SQL datasource: it opens the deployment's database (SQLite through node:sqlite), runs each owner's migrations under one lock, and hides the dialect differences behind the datasourceSql service; it knows no table of its own.

Part of [lyteboat](https://github.com/lyteboat/lyteboat), an agent harness for business agents built on DeepSeek Harness. Its source is [`lyteboat/plugins/datasource-sql`](https://github.com/lyteboat/lyteboat/tree/master/lyteboat/plugins/datasource-sql); the repository README explains how the packages fit together and how a project outside the repository installs them.
