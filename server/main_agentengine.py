"""
Google Agent Engine Entrypoint
==============================
Deploys agent_engine.py as a Vertex AI Reasoning Engine.
Each `query()` call compiles the inline flow JSON and runs it.

Prerequisites:
    pip install google-cloud-aiplatform[reasoning_engines,langchain]

Usage (after deployment):
    from vertexai.preview import reasoning_engines
    remote_app = reasoning_engines.ReasoningEngine(resource_name)
    result = remote_app.query(flow_json={...}, input={...})
"""

import json
import time
import traceback


class AgentBuilderApp:
    """
    Vertex AI Reasoning Engine wrapper around agent_engine.py.
    Implements the set_up() + query() interface required by Google Agent Engine.
    """

    def __init__(self):
        self._eng = None

    def set_up(self):
        """Called once per instance after deployment; runs in the cloud container."""
        import agent_engine as _module
        self._eng = _module

    def query(
        self,
        *,
        flow_json: dict | None = None,
        input: dict | None = None,
        mock: bool = False,
        session_id: str | None = None,
        **kwargs,
    ) -> dict:
        """
        Execute a flow JSON against the agent engine.

        Args:
            flow_json: Full flow definition (nodes + edges).
            input:     Trigger payload for the flow.
            mock:      If True, skips real LLM calls (for testing).
            session_id: Optional caller-supplied session identifier.
        """
        if session_id is None:
            session_id = f"sess_{int(time.time())}"

        try:
            if self._eng is None:
                self.set_up()

            if not flow_json:
                return {
                    "status": "error",
                    "session_id": session_id,
                    "error": "flow_json is required",
                }

            if mock:
                self._eng.patch_mock_llm(flow_json, "default")

            flow_name = flow_json.get("name", "inline")
            print(f"[AgentBuilderApp] session={session_id}  flow={flow_name}  mock={mock}")

            runnable = self._eng.build_graph(flow_json)
            t0 = time.time()
            state = runnable.invoke({"input": input or {}})
            elapsed = round(time.time() - t0, 3)
            print(f"[AgentBuilderApp] Completed in {elapsed}s")

            branch = None
            for v in state.values():
                if isinstance(v, dict) and "branch" in v:
                    branch = v["branch"]

            return {
                "status":     "success",
                "session_id": session_id,
                "branch":     branch,
                "state":      state,
                "elapsed_s":  elapsed,
            }

        except Exception as exc:
            tb = traceback.format_exc()
            print(f"[AgentBuilderApp] ERROR: {exc}\n{tb}")
            return {
                "status":     "error",
                "session_id": session_id,
                "error":      str(exc),
                "traceback":  tb,
            }
