# Code workspace — contributor handoff draft

For: [teammate] · Prepared by: [owner] · First contribution: [to agree]

This is a selection draft, not a finalized standard or an assigned roadmap. Check the sections to include before sharing. “Built” describes the current app; “direction” describes the intended experience; “open” means the discussions did not settle a single answer. Examples from different tasks do not override one another by date.

## Choose what to share

| Include | Section | Purpose |
| --- | --- | --- |
| [ ] | 1. Original vision | Why this exists and where it should lead |
| [ ] | 2. Shared principles | What should remain consistent across contributions |
| [ ] | 3. Ways of working | Understanding, reviewing and writing code |
| [ ] | 4. Visual language | Objects, ownership, execution and connections |
| [ ] | 5. Navigation and readability | How exploring should feel |
| [ ] | 6. Current mechanics | What runs today and how the pieces fit |
| [ ] | 7. Memory and live execution | Ideas beyond the current viewer |
| [ ] | 8. Examples and domain conventions | What came from robotics or particular reviews |
| [ ] | 9. Open design questions | Choices a contributor must not silently settle |
| [ ] | 10. Limits and lessons | What the prototype has exposed |
| [ ] | 11. Contribution brief | A template for agreeing on one piece of work |
| [ ] | 12. Reference pack | Which files and maps to send with this handoff |

## 1. Original vision

**Direction.** Make programming something a person can see, explore and eventually build with their hands and movement. Reading and typing text should not be the only way to understand a program.

The starting inspiration was a microcontroller IDE's memory map: adding code and variables visibly occupied space. That led to the idea of composing software from small units, opening those units and inspecting the machinery inside. The unit might be a bit, byte or machine word; that was a question, not a chosen representation.

The larger ambition is an environment capable of designing a complete operating system. A module could have a small editable surface: describe what it should do, let an LLM produce the code, then inspect the resulting variables and logic inside it. The visualization must make generated code understandable, not conceal it.

The destination includes an IDE experience, possibly through VS Code, and eventually a headset where entering modules involves moving through space. The current product name is **Code workspace**. The original atom metaphor explains the origin; it is not the product's branding or a settled data model.

## 2. Shared principles

**Common intent across the discussions.**

- **Show meaning.** Explain what exists, who owns it, where it runs and how it interacts. A file tree alone is not that explanation.
- **Reveal detail progressively.** Start with the relevant owners. Open one to its working parts, then its function logic. Depth follows the question, not file length.
- **Keep structure and behaviour distinct.** Ownership is not execution order. An action is usually a step performed by a thing; a function flowchart can show those steps directly.
- **Keep evidence visible.** Link explanations to source and revisions. Distinguish current code, a proposed design and uncertain claims. An animated explanation is not a recorded execution.
- **Preserve orientation.** Stable names, comparisons and room locations let people return to what they were investigating. Cosmetic changes must not masquerade as code changes.
- **Make reading easy.** A focused view should make sense within a minute. Short descriptions, clear connections and useful detail matter more than visual spectacle.
- **Respect the intended design.** Show the user's decisions. Put the agent's additional suggestions in chat, not silently into the map.

These principles apply across languages and domains. The intent is to explain a Rust warehouse system or embedded firmware as well as DimOS.

## 3. Ways of working

| Purpose | What the visualization should do |
| --- | --- |
| Understand existing code | Begin with a question, explain the boundary and follow the relevant internals. Show what was omitted. |
| Review a PR or branch | Explain the change and lasting effect first. Group related changes in review order. Pin findings to their pieces. |
| Compare versions or designs | Reuse unchanged definitions, names, summaries and markers. Keep positions stable where possible. Only real differences should look different. |
| Design and write code | Express intended behaviour, inspect generated internals, then revise them. This is the larger direction, not a completed editor. |
| Explain to someone else | Keep the chosen example consistent; hide clutter and reveal details when needed. |

A PR review is a map plus any necessary authored function/workflow charts and comments, followed by a short chat verdict. It should not require touring a separate room for every changed file. Static dependencies can determine grouping, spacing and review order without drawing a pipe for every dependency.

**Built entry point:** Agent prompt takes a PR, branch or local folder and the user's intention. It prepares instructions to paste into an external agent chat. It does not launch the agent or enforce the finished map's meaning.

## 4. Visual language

**Structure.** At an architectural level, boxes identify actual programs, modules, threads, hardware or owned working parts. The top view shows the relevant owners and links. Owned parts remain inside their owner even when implemented in another file or PR.

A module review overview can show neighbouring modules as plain named boxes. Entering that module is different: the room shows its internals, with outside relationships represented at the boundary. A port identifies what crosses that boundary, its type and its source or destination.

**Behaviour.** Walkthrough steps explain what a piece does and, where supported by the code, what would go wrong without a step. Function interiors use decisions, branches, returns and errors. A call can open the called function's flowchart. This is an explanatory path, not proof that a shared function belongs exclusively to one caller.

**Repetition.** Threads and repeating loops should share a recognizable round form (`thread: true`). Cycle logic is the loop seen from inside, not a second independent loop. Helpers such as a codec or interpolator are alongside that logic within the room.

**Connections.** Continuous data, calls, data read once and flowchart control order have different meanings. Arrows follow the real direction of transfer. Ports, topic lines and topic names share a colour. Motion must not imply measured speed or live execution without evidence.

**Markers and names.** The implemented dish, mast and arch mean subscriber, publisher and RPC respectively. Apply them only where the source supports that meaning. Use the user's names and real code names, with clear role names for workers. Full names must be readable. Do not replace a precise name with an invented nickname.

The precise meanings of cylinders, input/output shapes and call motion need reconciliation; see section 9. Current rendering is an implementation reference, not proof that those choices are final.

## 5. Navigation and readability

**Intended experience.** Architectural form should help explain purpose and relationships without becoming literal skyscrapers or a hard-to-navigate galaxy. Importance does not justify arbitrary elevation. Default to a flat readable map; use height only when it explains meaningful stack boundaries. Top view should not hide one box behind another.

An **area/view** is a sidebar entry. A **page** is a tab inside that view. A **room** is the interior reached by opening a piece. Comparable applications, robots or designs belong on pages of the same view. Each room states its scope and omissions in a short description.

**Built interactions:** hover highlights relevant pieces and paths; ports expose details; click pins a selection; double-click enters; Escape returns. Views retain the nested room last visited. Tiles allow parallel exploration. Sync connects cameras across tiles and follows navigation when the tiles show the same map.

Both sidebars collapse. Building labels sit below platforms, scale within a readable range and can be hidden until hover or selection. Connection labels have their own toggle. The primary navigation requirement is returning to the right room or layer; preserving an exact camera angle is secondary.

## 6. Current mechanics

**Built.** A browser viewer connects to a shared Python server. An external agent can author a portable JSON map and save it through that server. No mapped program is executed by displaying its map.

```mermaid
%%{init: {"flowchart": {"curve": "stepAfter", "nodeSpacing": 35, "rankSpacing": 45}}}%%
flowchart LR
  source[Repository] -->|source| agent[External agent]
  agent -->|map JSON| server[Workspace server]
  server <-->|maps and comments| browser[Browser viewer]
  server -->|save| storage[(Maps and discussions)]
```

The user gives the agent a source and a question through `prompt.md`. No codebases or maps are bundled. The server has automatic importers: Python receives structural and function-flow analysis; other supported languages mainly receive source sections. An authored explanation must add the meaning and depth the importer cannot establish.

| Part | Responsibility | Reference |
| --- | --- | --- |
| Python HTTP server | Serve the viewer and workspace/discussion API | `start.py` |
| Source and comparison builders | Read repositories, revisions, differences and Python structure | `workspace.py`, `build.py`, `feature.py`, `flow.py`, `dependencies.py`, `comparison.py` |
| Portable map | Areas, scenes, nodes, ports, connections, steps and source references | `MODEL.md` |
| Browser | Draw scenes, route connections, navigate, compare and inspect | `dist/app.js`, `dist/layout.mjs`, `dist/graphics.js` |
| Saved workspaces | Maps and embedded source snapshots | `.workspaces/` |
| Discussion store | Shared selection, comments and replies | `.review.sqlite3`, `review.py` |

Imports survive refresh and server restart. Uploading an imported map with the same title replaces that map while retaining its workspace ID. Exports include source snapshots; discussions are stored separately.

Multiple PCs reach the same server, normally through SSH or VS Code forwarding. Maps and discussions are shared; chat histories are not. Selecting a piece gives an agent retrievable context, but does not automatically start a chat turn. The most recent shared selection wins. Tile arrangements stay in the browser session.

The prototype uses Three.js with one graphics context shared across tiles and HTML-based labels. Layout and routing are computed from map structure and reused when rooms reopen. The viewer has a software fallback if GPU rendering fails, but that fallback can be much slower on dense maps.

## 7. Memory and live execution

**Direction, not implemented.** Source/binary footprint and live RAM are different views. A small point-cloud variable can refer to millions of points at runtime. A container's declaration size does not describe the size of the data it will hold.

Ideas discussed include expanding containers, visible bounds, distinct treatment of unbounded growth and detecting memory that keeps growing. Whether a spatial capacity should become an enforced program limit was left open. Constants and variables alone do not settle allocation behaviour.

A future debugger should let someone enter a graph algorithm and step through a search: see the current node, the traversal state and changing variables. It should distinguish source-level explanation from actual recorded state. The required depth of pointer and allocation modelling is still open.

Natural-language code editing, execution stepping, live memory, embedded LLM chat and headset interaction remain larger goals. The current viewer does not provide them as working development controls.

## 8. Discussion references and domain conventions

These are historical discussion cases, not bundled examples or universal software categories.

| Example discussed | What it exercises |
| --- | --- |
| DimOS core and blueprint launch | Construction, wiring, worker startup and shutdown |
| ControlCoordinator | Task ownership and communication through a hardware module |
| sim2 and dual xArm | Hosts, namespaces, real/sim relationships and consistent comparison examples |
| Alfred Arduino firmware and PillarController | Existing firmware, state transitions, pulse timing and error paths |
| Stepper-driver firmware | Desired extension from understanding firmware to building it |
| R1 Pro control stack | Cross-stack boundaries, dense maps, layers, proposals and comparisons |
| NativeModuleConfig.resolve_paths | Explaining exactly which branch produces a missing-file error |
| Rust examples and arbitrary repositories | Keeping the language general rather than tied to robotics |

For DimOS architectural maps, application modules, connection modules, hardware modules and ControlCoordinators share the user-space application level. A coordinator/task can be named together as `Coordinator.Task`; the task is not an independent peer. A coordinator communicates through the robot's hardware module, with lower control behind that module.

Robot-specific levels discussed were off-robot, user space, kernel space, bus and firmware. Topic families have an existing palette in the module-map standard. Real/sim placement, namespaces and hardware-specific boundaries should appear only when they explain the chosen question.

Robot comparison videos were a separate presentation request: scripted motion, a full camera orbit, a camera-image inset and environment labels. That is not a requirement for ordinary code maps.

## 9. Open design questions

These are tensions to resolve deliberately, not decisions for the contributor to infer from the latest message.

| Question | Positions explored | Shared requirement |
| --- | --- | --- |
| What is an atom? | Bit, byte, machine word, or a more abstract unit | Detail can be opened without forcing low-level memory concerns on every task |
| What does a cylinder mean? | All held data, including memory; alternatively only disk files/databases | Readers can distinguish storage, state and working machinery |
| How do calls look? | Thin static calls; alternatively a pulse out and back | Calls remain distinct from continuous streams and do not distract |
| How do reads made once look? | Dotted static lines; current renderer uses solid static lines | Startup/read-once data must not appear continuous |
| How do inputs and outputs look? | Same small block shape; reference uses solid outputs and hollow inputs | Direction, type and matching topic are clear |
| What belongs in a function room? | Called functions “inside” the caller; helpers outside Cycle logic | Explain behaviour without inventing ownership or independent threads |
| How do names work? | Exact code names; concise role labels | Recognizable, unambiguous and readable without clipping |
| How does physical size relate to memory? | Footprint, runtime data, bounded capacity | Never imply an allocation or limit without evidence |
| How are top view and layers reconciled? | Full 3D space, platforms, architectural floors | Readable plan view, meaningful depth, no arbitrary sub-levels |

## 10. Limits and lessons

**Known boundary:** the prompt guides agents; it does not enforce a semantic standard. JSON validation checks structure, not whether an explanation is true or useful. Source links remain essential.

**Observed in use:** uniform cubes felt lifeless; literal cities and arbitrary elevations made reading harder. Formal floor slabs were too rigid. Connection routes sharing junctions obscured endpoints. Oversized call animations distracted. Labels covered ports and paths. These observations motivate clarity, not one mandated decorative style.

**Current work and remaining checks:** routing and reopening performance have been improved; label controls and tiling are built. Long-name clipping and top-view overlap have been reported and should be checked against representative maps. GPU failures, software-rendering slowness and intermittent server/static-file failures have also occurred; this handoff does not claim all underlying causes are resolved.

Automated screenshots must stub `/api/selection` and `/api/review` to avoid changing another person's selected piece. Test on temporary workspaces and discussion stores. Preserve the existing `.workspaces/` and `.review.sqlite3`. Restart the service that owns the server port rather than launching a competing server.

Outside the tool, visual explanations use local Markdown and simple Mermaid diagrams: one idea, roughly seven boxes or fewer, short labels and right-angle lines. They are not automatically published pages.

## 11. Contribution brief — fill together

No first contribution or priority is assigned by this draft. Areas already requested include clearer map authoring, consistent visual meaning, deeper language/function explanations, readable navigation and comparisons, code editing, live debugging/memory and immersive interaction.

| Field | Agreement |
| --- | --- |
| User problem / question | [One sentence] |
| Relevant principle | [From section 2] |
| Scope and intended outcome | [What this contribution delivers] |
| Explicit exclusions | [What remains for another contribution] |
| Reference example and revision | [One representative map/source snapshot] |
| Depth needed | [Overview → internals → function logic, as appropriate] |
| Design choices requiring agreement | [Relevant questions from section 9] |
| Observable success | [What someone can understand or do afterward] |
| Validation | [Source checks, interaction checks and visual inspection] |
| Delivery | [Files, map or app change; how to open it] |

## 12. Reference pack — select before sharing

- [ ] This handoff, with only the agreed sections.
- [ ] [prompt.md](prompt.md): instructions an agent can use to build an explanation.
- [ ] [MODEL.md](MODEL.md): the supported map format and fields.
- [ ] [RULES.md](RULES.md): existing visual/evidence conventions; some reflect earlier experiments.
- [ ] [README.md](README.md): vision, screenshots and quick start.
- [ ] [AGENT_GUIDE.md](AGENT_GUIDE.md): detailed setup, features and current implementation limits.
- [ ] DimOS module-map standard and its reference examples, if the contribution concerns robotics. These live in the separate `module-map-standard` folder.
- [ ] One chosen exported map: [name and revision]. Exports include source text; choose the example intentionally.
- [ ] Relevant app source files for the agreed contribution.
- [ ] Connection instructions, if shared-server access is intended. Review `SHARED_SERVER.md` separately; it contains host-specific details.

No server addresses, credentials, saved discussions or source-map exports are included in this draft. Nothing has been sent to the teammate.
