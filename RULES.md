# Visual and evidence rules

## The workspace

Use a stable spatial layout to understand and build software. Position is not a RAM address. Size is not an allocation limit. Resizing a visual must not silently change code.

Machinery has a procedurally generated form; cylinders represent stored data. Architecture supplies hierarchy and orientation, without requiring literal buildings. Connections are routed through three-dimensional space. Shells become transparent when inspected. Opening a piece creates a room for that piece; neighbours stay plain boxes. Use real source names. Keep explanations short and describe what a caller gets.

The DimOS-specific reference is `/path/to/module-map-standard/STANDARD.md`. Its robot topic colours and machine zones belong to that domain; they are not universal categories for firmware or other programs. This generic viewer uses blue for data paths and neutral grey for calls, with a visible legend. The robot topic palette remains a separate domain-specific convention.

Layouts use the supplied connection graph and the contents of each piece. More connected branching machinery can receive a broader form, but all pieces share the same base level by default. Connectivity and importance do not determine elevation. No class name receives special positioning. Prominence describes the current view's connectivity, not an absolute measure of importance.

Use vertical separation only when a view intentionally represents meaningful layers. What a layer means depends on the subject; do not hardcode a firmware/application distinction or infer layers from names, connections or importance. The current maps define no such layers and keep their machinery on one base level. Links still route around occupied volumes in three dimensions, with softly rounded bends. A faint ground reference, fixed up direction and top/side/home views preserve orientation. The layout remains deterministic.

Small pieces have rounded forms; larger interiors use articulated shells; branches have junction forms; explicit loops have open centres. A roof dish marks a subscriber, a mast with a ring marks a publisher and an upright arch marks RPC methods, only where the map says so. Moving signals show connection direction only. Rooms without connections show their contents without inventing flow.

A room without connections whose pieces record what they depend on is a landscape, not a wiring diagram. Pieces stand along a winding path, left to right, in review order: what others depend on comes first, its dependents after. Pieces that depend on the same thing stand together; a wide gap means the next piece shares nothing with the last. Size follows changed lines, so the main change is the largest piece; unchanged context is small and faint. A small number by each name gives the step. Hovering or selecting a piece lights what it depends on and what depends on it, directly or through others, and dims the rest; no wires are drawn. Dependencies are static references (calls, imports, names), not runtime order.

## Inspection interactions

The working references are `reference/sim2-map.html` and `reference/dual-xarm.html` under `/path/to/module-map-standard/`. Check their behaviour as well as the written standard when changing interactions.

Hovering machinery temporarily highlights its connected paths and peers, and dims unrelated pieces. Clicking pins the selection. Leaving a hover restores the pinned selection. Clicking empty space clears the pin; Reset view also clears filters.

Ports are pickable objects, with priority over their own shell. Each named signal has one port per owner and direction, even with several peers. Data outputs are raised blocks and data inputs are hollow squares on the top face. Calls use round endpoints. Tooltips name the owner, signal, direction, type when supplied, and connected peers. An unconnected declared port says that no partner is drawn.

The legend isolates connection kinds and the selector isolates named connections. The inspector lists input and output ports as keyboard-accessible controls. Label placement must not cover port hit targets. Keep hover, pinned selection, walkthrough position and filters as separate state.

Generic data relationships are labelled sends/receives. Only explicit topic metadata uses publishes/subscribes. Robot-specific topic families, frame trees, and real/simulation or current/proposed toggles require their corresponding map data; do not fabricate them for generic code.

## Structure and sequence

Structure shows what a piece contains and connects to. Sequence shows what happens next. Each remains useful independently.

A source walkthrough explains code. It is never labelled as a live trace. Branches and concurrency must be described, not turned into a fabricated single execution order. Python syntax expansion shows source order, not runtime order.

Show current memory and growth only when measurements exist. Source length does not measure RAM. Constants and variables are not substitutes for fixed and growing allocations. An observed maximum is not an enforced capacity.

## Source grounding

Every authored object and step points to a source file and line. Keep repository revisions and file fingerprints. State missing evidence explicitly. Do not silently join incompatible versions or mistake an emulator for firmware.

The JSON model is language-independent. Extractors and debugger integrations are language-specific. An LLM may write explanations and propose changes; code structure and execution evidence must remain inspectable.

## Direction

Natural-language instructions on an object will describe its desired behaviour. Generated code and variables should become visible inside it. Editing, actual execution stepping, runtime memory and immersive interaction remain part of the intended environment. They are not represented as working controls in the current inspector.
