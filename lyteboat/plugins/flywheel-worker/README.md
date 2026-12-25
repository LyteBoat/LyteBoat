# @lyteboat/flywheel-worker

Lyteboat's flywheel worker: the standing process that finds ended turns in the turn metrics, queues and leases scoring jobs within each agent's token budget, and purges what outlived its retention.

Part of [lyteboat](https://github.com/lyteboat/lyteboat), an agent harness for business agents built on DeepSeek Harness. Its source is [`lyteboat/plugins/flywheel-worker`](https://github.com/lyteboat/lyteboat/tree/master/lyteboat/plugins/flywheel-worker); the repository README explains how the packages fit together and how a project outside the repository installs them.
