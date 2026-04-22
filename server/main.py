"""
AgentCore Runtime Entrypoint
============================
Wraps agent_engine.py with the two endpoints AgentCore Runtime requires:

    POST /invocations  — execute the agent flow
    GET  /ping         — health check (AgentCore calls this to verify the microVM is alive)

The @app.entrypoint decorator handles the HTTP server automatically.
AgentCore spins up a fresh microVM for every new session_id.
Each session gets isolated CPU, memory, and filesystem — zero cross-session leakage.

Payload contract (what the caller sends):
    {
        "flow":     "rcm_flow.json",       # which flow to run (optional, defaults to RCM)
        "scenario": "needs_fix",           # picks test_scenarios[scenario] from the flow JSON
        "input":    { ... }                # OR pass raw input directly (overrides scenario)
        "mock":     false                  # true = mock LLM, no Bedrock call
    }

Response:
    {
        "agent_id":    "ag_rcm_001",
        "session_id":  "sess_abc123",
        "flow":        "rcm_flow.json",
        "branch":      "n7b_human_review",
        "state":       { ...full accumulated state... },
        "elapsed_s":   1.32
    }
"""

import json
import os
import time
import traceback

from bedrock_agentcore import BedrockAgentCoreApp

# ── AgentCore SDK app ─────────────────────────────────────────
# Keep module-level imports minimal so the process passes the 30s
# initialization health-check before any heavy work happens.
# agent_engine / langgraph / boto3 are imported lazily inside invoke().
app = BedrockAgentCoreApp()

DEFAULT_FLOW = os.environ.get("AGENT_FLOW_FILE", "rcm_flow.json")

# Module-level cache so the engine is only imported once per microVM session
_eng = None

def _get_engine():
    global _eng
    if _eng is None:
        import agent_engine as _module
        _eng = _module
    return _eng

@app.entrypoint
def invoke(payload: dict) -> dict:
    """
    Called by AgentCore Runtime on every POST /invocations.
    `payload` is the parsed JSON body from the caller.
    Returns a dict that AgentCore serialises back as JSON.
    """
    flow_file    = payload.get("flow", DEFAULT_FLOW)
    scenario     = payload.get("scenario", "default")
    mock_mode    = payload.get("mock", False)
    raw_input    = payload.get("input")           # caller can pass input directly
    session_id   = payload.get("session_id", f"sess_{int(time.time())}")

    print(f"[entrypoint] session={session_id}  flow={flow_file}  mock={mock_mode}")

    try:
        eng = _get_engine()   # lazy import happens here, after health-check passes

        # If caller passed inline flow JSON, compile and run it directly
        flow_json_inline = payload.get("flow_json")
        if flow_json_inline:
            final_state = _run_with_json(eng, flow_json_inline, raw_input or {}, mock_mode, scenario)
        # If caller passed raw input, use it; otherwise let run() look up
        # test_scenarios[scenario] from the flow JSON
        elif raw_input:
            final_state = _run_with_input(eng, flow_file, raw_input, mock_mode, scenario)
        else:
            final_state = eng.run(
                flow_path        = flow_file,
                input_data       = None,
                mock             = mock_mode,
                scenario_name    = scenario,
                _scenario_lookup = True,
            )

        # Extract the key summary fields for the response
        branch = None
        for k, v in final_state.items():
            if isinstance(v, dict) and "branch" in v:
                branch = v["branch"]

        return {
            "status":     "success",
            "session_id": session_id,
            "flow":       flow_file,
            "scenario":   scenario,
            "branch":     branch,
            "state":      final_state,
        }

    except Exception as exc:
        tb = traceback.format_exc()
        print(f"[entrypoint] ERROR: {exc}\n{tb}")
        return {
            "status":     "error",
            "session_id": session_id,
            "error":      str(exc),
            "traceback":  tb,
        }


def _run_with_json(eng, agent_def: dict, input_data: dict,
                   mock: bool, scenario: str) -> dict:
    """Compile and run an inline flow definition dict."""
    if mock:
        eng.patch_mock_llm(agent_def, scenario)

    flow_name = agent_def.get("name", "inline")
    print(f"[entrypoint] Compiling inline flow '{flow_name}' ...")
    runnable = eng.build_graph(agent_def)
    print("[entrypoint] Graph compiled. Running ...\n")

    t0    = time.time()
    state = runnable.invoke({"input": input_data})
    print(f"\n[entrypoint] Completed in {time.time() - t0:.3f}s")
    return state


def _run_with_input(eng, flow_file: str, input_data: dict,
                    mock: bool, scenario: str) -> dict:
    """Run the engine with a pre-supplied input dict."""
    with open(flow_file) as f:
        agent_def = json.load(f)

    if mock:
        eng.patch_mock_llm(agent_def, scenario)

    print(f"[entrypoint] Compiling graph from {flow_file} ...")
    runnable = eng.build_graph(agent_def)
    print("[entrypoint] Graph compiled. Running ...\n")

    t0    = time.time()
    state = runnable.invoke({"input": input_data})
    print(f"\n[entrypoint] Completed in {time.time() - t0:.3f}s")
    return state


if __name__ == "__main__":
    # Local dev: python main.py  →  starts HTTP server on port 8080
    app.run()