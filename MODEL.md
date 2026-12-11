# Map format, version 1

The renderer reads a saved workspace through `/api/workspaces/<id>/model.json` and `/sources.json`. Export map combines both into one portable JSON file. Nothing in this format executes code. There is no bundled default map.

An area file in `maps/` contains `id`, `title`, `description`, and `scenes`. Its root scene has the area's ID. A scene contains `id`, `title`, `description`, `nodes`, `edges`, and `steps`.

```json
{
  "id": "example",
  "title": "Example",
  "description": "What this machinery does.",
  "scenes": [{
    "id": "example",
    "title": "Example",
    "description": "An explanation grounded in the source.",
    "nodes": [{
      "id": "worker",
      "name": "Worker",
      "kind": "component",
      "summary": "Processes queued work.",
      "source": {"path": "src/worker.py", "line": 8}
    }],
    "edges": [],
    "steps": [{
      "title": "Create the worker",
      "detail": "Explain the actual action, including concurrency or conditions.",
      "node": "worker",
      "source": {"path": "src/worker.py", "line": 8}
    }]
  }]
}
```

`kind` is `component` or `data`. An optional `inside` names another scene. Nodes are unique within a scene; scenes are unique across the map. An edge has `from`, `to`, `label`, and `kind` (`call` or `data`). Both endpoints and each step's `node` must belong to that scene.

`source.path` is checkout-relative, absolute, or `snapshot:` followed by a path under the map project's `snapshots/` directory. Lines start at 1. `source.ref` optionally identifies a pinned external revision. The builder validates references, edges and line ranges; reviewers must still verify meaning.

The built model contains `version: 1`, `title`, `root`, `revision`, `areas` (area metadata without scenes), `scenes` (one flat array), and `inventory` (files with `path`, `scope`, `scene`, `language`, `sourceBytes`, `symbols`). `coverage` reports file, room and walkthrough counts. `sourceBytes` describes file size only.

`sources.json` maps each source path to `{ "text": "file contents", "sha256": "fingerprint" }`. A portable exported map carries this object under `sources`. Source snapshots are intentionally included; review what you share.

To produce a portable map without the UI:

```python
import json
from pathlib import Path

folder = Path('/tmp/another-map')
model = json.loads((folder / 'model.json').read_text())
model['sources'] = json.loads((folder / 'sources.json').read_text())
(folder / 'portable.json').write_text(json.dumps(model))
```

## Ports

Edges derive one port per `(owner, direction, kind, name)`. The name is `edge.topic` when supplied, otherwise `edge.label`. An optional `edge.type` is displayed verbatim. Several readers or senders share the same port. Only explicit `topic` metadata is described as publishing or subscribing.

A node may declare extra ports, including ports with no connected edge:

```json
"ports": [{"name": "scan", "direction": "out", "kind": "data", "topic": "scan", "type": "PointCloud", "summary": "Latest scan."}]
```

Directions are `in` or `out`; kinds are `data` (default) or `call`. Names must be nonempty and unique for that node, direction and kind. Declared ports merge with matching derived ports. No missing partner, topic type or publication rate is inferred.

Pipe, port and inspector colours identify the same signal. Known topic names use the reference palette: robot state blue, commands orange, world state teal, files amber, camera pink, point clouds green, transforms purple and simulation commands red. Other names receive distinct colours within a view until the twelve-colour palette fills; their colours do not imply a role. Names and input/output shapes remain available, and selecting a legend entry isolates that named signal.

Routing strongly discourages shared runs and junctions between unrelated signals. A short branch near a genuinely shared port remains allowed. Neighbouring port exits are staggered in height; machinery keeps its authored level.

## Feature comparisons

In generated feature rooms, each changed file and changed Python definition carries `dependsOn` and `changedLines`. `dependsOn` lists the IDs of the changed pieces it calls, imports or references at the head commit, across files; IDs outside the room still group and order pieces. A file depends on the changed files it imports or whose definitions it uses. A method called on an object of unknown type matches by name when its file is imported directly or through one module. `changedLines` counts added and removed lines. A piece without `changedLines` is unchanged context. A room without edges where any node has `dependsOn` is laid out as a landscape (see `RULES.md`). Implementation files are listed in review order and tests follow the code they use.

Optional `comparison` records pinned `head`, `base`, and `mergeBase` commits; branch names; author-attributed intent and its source; commit subjects; and changed `files`. Each file has a Git status, current and old paths, a unified patch, and nullable `beforeSource`/`afterSource` keys. The before snapshot comes from `mergeBase`, not the current base tip. Binary or absent text has a null source key. Source keys prefixed `before:` distinguish the previous version.

A node's optional `diffPath` selects its file in the diff viewer. `featureIntent: true` opens the author description. Static call edges carry a `source` reference to the actual call expression. A matched definition is context, not proof of runtime dispatch. `workspaceId` keeps comments separate between snapshots of the same local branch.

## Architectural layers

A node can carry a finite numeric `level`. When at least one node supplies it, node bases sit at `level × 8`; unspecified levels default to zero. Connection-driven placement still uses both horizontal axes. A soft pull between connected layers shortens links while preserving the original layout's spread. There are no floor slabs or mandatory rows.

Optional scene metadata `levels: [{level, name, host}]` supplies small orientation labels beside the leftmost platform on each occupied layer. `host: true` marks a label blue; `host: false` marks it amber; omitted host is neutral. Missing names use “Layer N”. Scenes without numeric levels keep their existing flat placement. Height expresses an authored architectural boundary, not importance or memory usage.

## Threads and connection motion

In authored maps, `thread: true` gives a component the round drum and ring: it runs independently and repeats. Other components use rounded boxes; data retains its cylinder. Size still reflects connections and contents. Generated source-structure views (inventory-backed scenes without walkthroughs or thread annotations) retain their procedural shapes; these shapes do not assert that code runs in a thread.

Data connections flow one way unless `once: true` marks a read-once connection, drawn as a plain solid line without motion. Each call has one short pulse that travels the full path to the callee and back. Its thickness and length match a data dash; data keeps its repeated one-way flow. Every connection has an arrowhead at its destination. Flow defaults on, is saved in this browser, and is suppressed by reduced-motion preferences. One shared shader offset advances at about 20 Hz only when a visible data path or call is moving and the document is visible. The existing continuous renderer remains in use; no geometry is rebuilt for motion. Movement indicates direction, never measured runtime activity.

## Subscribers, publishers and RPCs

In authored maps, `subscriber: true` puts a dish on one end of a node's roof: it receives a stream. `publisher: true` puts a thin mast with a ring on the roof, about as tall as the node: it sends a stream. A node can have neither, one or both, with any shape, including `thread: true`. Markers do not change a node's shape, size, position or ports. Set them only where the source explicitly subscribes or publishes; they are never inferred. Each value must be `true` or `false`.

`rpc: true` puts a small upright arch on the other end of the roof: the node is one or more RPC methods that other modules call and get an answer back. It can share a node with a dish and a mast; with all three, the mast stands in the middle. Set it only where the source declares the methods as RPCs, never by inference.

## Function flowcharts

A scene can set `view: "flowchart"`. It uses the shared 3D canvas: extruded diamonds for conditions, rectangular blocks for actions, and rounded blocks for return/error exits. Pieces share one level; arrows follow the branches across that level, with loop arrows routed around the outside. Branch labels remain visible, and orbit, zoom, top view, source inspection and discussion work as in other rooms. Its `component` nodes use `category: "decision"`, `"action"`, `"return"` or `"error"`. Edges use `kind: "control"` with branch labels such as `Yes` and `No`, or no label for a plain next step; these arrows mean the next step, never a call or a data connection. An arrow back to an earlier step is a loop's next round. Optional `inputs` and `outputs` explain the function boundary. Each node can carry the usual source reference. A node's `inside` names another function's flowchart; double-click or Enter opens it and Escape returns. Selecting an exit highlights its preceding decisions.

Feature maps generate a flowchart for every Python function in a changed file (`flow.py`), under both the changed function's feature scene and its source-structure scene. `if`/`elif`/`else` and `a if test else b` become questions; `for` and `while` become loop questions; `try`/`except` branches from the first step of the `try`; `return` and `raise` are exits; a run of plain statements is one step. Labels are trimmed source text. A step that calls a function with its own flowchart in the map opens it.

An authored scene in `maps/functions/*.json` replaces the generated one when its `id` matches and its `source.ref` equals the built head commit. Authored charts say in plain words what each question asks and what the caller gets. Flowcharts are source explanations, not execution traces. Authored charts are supplied separately from the tool.
