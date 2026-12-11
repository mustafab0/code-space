# Code workspace

**Explore a program by opening it up.**

Software is easier to understand when you can see its parts, follow their connections and look inside. Code workspace turns a codebase into an explorable map: start with the system, enter a module, then follow the logic down to its source.

![DimOS core shown as connected pieces in Code workspace](docs/images/explore.png)

*Follow a blueprint from launch to running modules. Hover a piece to trace its connections.*

## The vision

Programming should be something we can see and work with spatially, using our hands and movement as well as a keyboard. A module becomes something you can enter. Its data and working parts become things you can inspect. Describe a change in plain language, then see and understand what the generated code actually does.

The long-term goal is to understand, review and build whole systems this way—even an operating system—and eventually walk through them in a headset.

Today, this is a browser-based prototype for **understanding and reviewing code**. Code editing, live debugging, memory inspection and headset interaction are still ahead.

## See the whole and the detail

Open a piece to explore its internals. Follow a source walkthrough, inspect a function's branches, or keep multiple views side by side. Leave a comment on the exact piece you want to discuss.

![A system overview beside the interior of ModuleCoordinator.build](docs/images/inside.png)

*Keep the overview beside the machinery inside it. Each tile can be explored independently.*

## Try it

With Python 3.10+ and Git installed, run these commands from the project folder:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python start.py
```

Open **http://localhost:8766**. Choose **Open workspace** and enter a local repository or GitHub URL, or use **Load map** for a map you already have. Hover to trace connections, double-click to enter, and press Escape to go back. No codebases or maps are bundled.

For your own code, click **Agent prompt**, add a PR, branch or folder and your question, then paste the prompt into your agent chat. The agent needs access to the workspace server. Automatic imports provide source structure; deeper explanations still need an agent or a human author.

## Contribute

Start with the [vision and contributor handoff](HANDOFF.md). The visual language is still being developed; contributions should help people understand the program more clearly.

**For agents and technical setup:** [Agent guide](AGENT_GUIDE.md) · [Map-authoring prompt](prompt.md) · [Map format](MODEL.md) · [Shared server setup](SHARED_SERVER.md)

[MIT licensed](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for the vendored browser library.
