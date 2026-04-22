"""
agent_engine.py
===============
Generic agent engine — executes any agent definition JSON as a LangGraph flow.

This file handles ONLY:
    - Graph compilation (build_graph)
    - Execution entry point (run)
    - CLI (main)

All node logic, mock tools, LLM client, and helpers live in utils.py.
To add or change a node type, edit utils.py — this file never needs to change.

Usage:
    python agent_engine.py --flow rcm_flow.json --scenario needs_fix --mock
    python agent_engine.py --flow rcm_flow.json --scenario clean
    python agent_engine.py --flow rcm_flow.json --scenario denial
    python agent_engine.py --flow my_flow.json --input '{"key":"val"}' --mock
"""

import argparse
import json
import sys
import time

from langgraph.graph import StateGraph, END

from utils import (
    AgentState,
    NodeRegistry,
    patch_mock_llm,
    print_summary,
)


# ══════════════════════════════════════════════════════════════════
# GRAPH BUILDER
# ══════════════════════════════════════════════════════════════════

def build_graph(agent_def: dict):
    """
    Compile any valid agent definition JSON into a runnable LangGraph.

    Rules:
    - State type is AgentState (Annotated[dict, _merge]) — no hardcoded keys.
    - Every node fn returns {node_id: {...}} — auto-merged into state.
    - Router nodes write {node_id: {branch: target_node_id}}.
    - Conditional edges read state[router_id]['branch'] to route.
    - Multiple branches converge automatically (LangGraph handles fan-in).
    """
    nodes   = agent_def["nodes"]
    edges   = agent_def["edges"]
    prompts = agent_def.get("prompt_templates", {})

    router_ids  = {n["id"] for n in nodes if n["type"] == "flow.router"}
    cond_edges: dict[str, dict] = {}   # router_id → {target_id: target_id}

    for edge in edges:
        if edge["from"] in router_ids:
            cond_edges.setdefault(edge["from"], {})
            cond_edges[edge["from"]][edge["to"]] = edge["to"]

    # ── Assemble the graph ───────────────────────────────────
    graph = StateGraph(AgentState)

    for node in nodes:
        graph.add_node(node["id"], NodeRegistry.make_node_fn(node, prompts))

    graph.set_entry_point(nodes[0]["id"])

    # Linear edges — skip router outgoing (added as conditional below)
    added: set[str] = set()
    for edge in edges:
        frm = edge["from"]
        if frm in router_ids or frm in added:
            continue
        graph.add_edge(frm, edge["to"])
        added.add(frm)

    # Conditional edges for router nodes
    for router_id, target_map in cond_edges.items():
        def _make_route(rid: str):
            def route(state: dict) -> str:
                out = state.get(rid, {})
                return out.get("branch", "") if isinstance(out, dict) else ""
            return route
        graph.add_conditional_edges(router_id, _make_route(router_id), target_map)

    return graph.compile()


# ══════════════════════════════════════════════════════════════════
# EXECUTION ENTRY POINT
# ══════════════════════════════════════════════════════════════════

def run(flow_path: str, input_data: dict = None, mock: bool = False,
        scenario_name: str = "default", _scenario_lookup: bool = False) -> dict:
    """
    Load a flow JSON, compile the graph, and execute it.

    Args:
        flow_path:     Path to the agent definition JSON file.
        input_data:    Trigger input dict (state['input']).
                       If None, loaded from agent_def['test_scenarios'][scenario_name].
        mock:          If True, patch call_bedrock with canned responses.
        scenario_name: Key used for mock_llm_responses and test_scenarios lookup.

    Returns:
        Final accumulated state dict with all node outputs.
    """
    with open(flow_path) as f:
        agent_def = json.load(f)

    # Resolve input from test_scenarios if not supplied
    if input_data is None:
        scenarios = agent_def.get("test_scenarios", {})
        if scenario_name in scenarios:
            input_data = scenarios[scenario_name]
        elif "default" in scenarios:
            input_data = scenarios["default"]
        elif scenarios:
            input_data = list(scenarios.values())[0]
        else:
            raise ValueError(
                f"No input_data supplied and no test_scenarios found in {flow_path}. "
                "Pass --input or add test_scenarios to the flow JSON."
            )

    if mock:
        patch_mock_llm(agent_def, scenario_name)

    print(f"\n[Engine] flow     : {agent_def.get('name', flow_path)}")
    print(f"[Engine] agent_id : {agent_def.get('agent_id', '?')}")
    print(f"[Engine] mode     : {'MOCK' if mock else 'LIVE (AWS Bedrock)'}")
    print(f"[Engine] scenario : {scenario_name}")
    print(f"[Engine] Compiling graph ...")

    runnable = build_graph(agent_def)
    print("[Engine] Graph compiled. Running ...\n")

    t0    = time.time()
    state = runnable.invoke({"input": input_data})
    elapsed = time.time() - t0

    print_summary(agent_def, state, elapsed)
    return state


# ══════════════════════════════════════════════════════════════════
# CLI
# ══════════════════════════════════════════════════════════════════

def main():
    parser = argparse.ArgumentParser(
        description="Generic agent engine — executes any agent definition JSON",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""
Examples:
  python agent_engine.py --flow rcm_flow.json --scenario needs_fix --mock
  python agent_engine.py --flow rcm_flow.json --scenario clean --mock
  python agent_engine.py --flow rcm_flow.json --scenario denial --mock
  python agent_engine.py --flow rcm_flow.json --scenario needs_fix
  python agent_engine.py --flow my_flow.json --input '{"key":"val"}' --mock
        """,
    )
    parser.add_argument("--flow",     required=True,
                        help="Path to agent definition JSON")
    parser.add_argument("--scenario", default="default",
                        help="Scenario name for test_scenarios / mock_llm_responses lookup")
    parser.add_argument("--input",    default=None,
                        help="JSON string to use as trigger input (overrides --scenario)")
    parser.add_argument("--mock",     action="store_true",
                        help="Mock LLM calls — no AWS credentials required")
    args = parser.parse_args()

    input_data = json.loads(args.input) if args.input else None

    run(
        flow_path     = args.flow,
        input_data    = input_data,
        mock          = args.mock,
        scenario_name = args.scenario,
    )


if __name__ == "__main__":
    main()