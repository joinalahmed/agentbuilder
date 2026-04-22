"""
deploy_agent_engine.py
======================
Packages and deploys the agent engine to Google Agent Engine
(Vertex AI Agent Platform — Agent Runtime).

This gives you a fully-managed serverless agent endpoint in ~5 minutes.

Usage:
    python deploy_agent_engine.py              # create new deployment
    python deploy_agent_engine.py --update     # update existing deployment
    python deploy_agent_engine.py --resource-name projects/.../reasoningEngines/123 --update

Prerequisites:
    pip install 'google-cloud-aiplatform[agent_engines,langchain]>=1.93.0'
    gcloud auth application-default login
    # OR set GOOGLE_APPLICATION_CREDENTIALS=/path/to/sa-key.json

Required env vars (in server/.env):
    GOOGLE_CLOUD_PROJECT=your-gcp-project-id
    GOOGLE_CLOUD_LOCATION=us-central1        # optional, defaults to us-central1

What this script does:
    1. Initialises a Vertex AI client with your project + location
    2. Builds an AgentBuilderApp (from main_agentengine.py) instance
    3. Calls client.agent_engines.create() — uploads code + deps to GCS automatically
    4. Waits until the engine is ready
    5. Saves the resource_name to .google_agent_engine_deploy.json
"""

import argparse
import json
import os
import sys

# Load .env so GOOGLE_CLOUD_PROJECT etc. are available
from dotenv import load_dotenv
load_dotenv()

PROJECT_ID      = os.getenv("GOOGLE_CLOUD_PROJECT")
LOCATION        = os.getenv("GOOGLE_CLOUD_LOCATION", "us-central1")
DISPLAY_NAME    = "valogent_agent_builder"
STAGING_BUCKET  = os.getenv("GOOGLE_STAGING_BUCKET", f"gs://{PROJECT_ID}-agent-engine-staging" if PROJECT_ID else "")

REQUIREMENTS = [
    "google-cloud-aiplatform[agent_engines,langchain]>=1.93.0",
    "google-cloud-storage>=2.0.0",
    "cloudpickle>=3.0.0",
    "pydantic>=2.0.0",
    "langgraph>=1.1.0",
    "boto3>=1.35.0",
    "python-dotenv>=1.0.0",
]

EXTRA_PACKAGES = [
    "agent_engine.py",
    "utils.py",
    "config.py",
]


def log(msg: str):
    print(f"[deploy-google] {msg}")


def _check_prereqs():
    if not PROJECT_ID:
        print("[deploy-google] ERROR: GOOGLE_CLOUD_PROJECT not set in .env")
        sys.exit(1)

    try:
        import vertexai  # noqa: F401
    except ImportError:
        print("[deploy-google] ERROR: google-cloud-aiplatform not installed.")
        print("  Run: pip install 'google-cloud-aiplatform[agent_engines,langchain]>=1.93.0'")
        sys.exit(1)


def _make_client():
    import vertexai
    return vertexai.Client(project=PROJECT_ID, location=LOCATION)


def _ensure_staging_bucket():
    """Create the GCS staging bucket if it doesn't exist."""
    from google.cloud import storage
    from google.cloud.exceptions import Conflict

    bucket_name = STAGING_BUCKET.removeprefix("gs://")
    gcs = storage.Client(project=PROJECT_ID)
    try:
        gcs.get_bucket(bucket_name)
        log(f"Staging bucket exists: {STAGING_BUCKET}")
    except Exception:
        log(f"Creating staging bucket: {STAGING_BUCKET} in {LOCATION} ...")
        bucket = gcs.bucket(bucket_name)
        bucket.storage_class = "STANDARD"
        try:
            gcs.create_bucket(bucket, location=LOCATION, project=PROJECT_ID)
            log("Staging bucket created.")
        except Conflict:
            log("Staging bucket already exists (race condition — continuing).")


def _fetch_logs(limit: int = 30):
    """Print recent Agent Engine logs from Cloud Logging."""
    print("\n" + "─" * 60)
    print("  Cloud Logging — recent Agent Engine entries")
    print("─" * 60)
    try:
        from google.cloud import logging as glog
        client = glog.Client(project=PROJECT_ID)
        entries = list(client.list_entries(
            filter_=(
                'resource.type="aiplatform.googleapis.com/AgentEngine" OR '
                'logName=~"agent_engine" OR '
                'logName=~"agentengine"'
            ),
            order_by=glog.DESCENDING,
            max_results=limit,
        ))
        if not entries:
            print("  No log entries found (logs may take ~1 min to appear).")
        for e in reversed(entries):
            sev  = getattr(e, 'severity', 'INFO')
            ts   = getattr(e, 'timestamp', '')
            msg  = e.payload if isinstance(e.payload, str) else json.dumps(e.payload)
            print(f"  [{sev}] {ts}  {msg[:200]}")
    except ImportError:
        print("  Install google-cloud-logging to auto-fetch logs:")
        print("    pip install google-cloud-logging")
    except Exception as exc:
        print(f"  Could not fetch logs: {exc}")
    print("─" * 60)
    print(f"\n  Or check manually:")
    print(f'  gcloud logging read \'resource.type="aiplatform.googleapis.com/AgentEngine"\' \\')
    print(f"    --project={PROJECT_ID} --limit=20 --format='table(timestamp,severity,textPayload)'\n")


def create_deployment() -> str:
    from main_agentengine import AgentBuilderApp

    _ensure_staging_bucket()
    client = _make_client()

    log(f"Creating Agent Engine in {PROJECT_ID}/{LOCATION} ...")
    log(f"  display_name   : {DISPLAY_NAME}")
    log(f"  staging_bucket : {STAGING_BUCKET}")
    log(f"  extra_packages : {EXTRA_PACKAGES}")

    local_agent = AgentBuilderApp()

    try:
        remote_agent = client.agent_engines.create(
            agent=local_agent,
            config={
                "requirements":    REQUIREMENTS,
                "extra_packages":  EXTRA_PACKAGES,
                "display_name":    DISPLAY_NAME,
                "description":     "Valogent agent builder — executes any flow JSON as a managed serverless agent",
                "staging_bucket":  STAGING_BUCKET,
            },
        )
    except RuntimeError as exc:
        print(f"\n[deploy-google] Deployment failed: {exc}")
        _fetch_logs()
        sys.exit(1)

    resource_name = remote_agent.api_resource.name
    log(f"Deployment complete: {resource_name}")
    return resource_name


def update_deployment(resource_name: str) -> str:
    from main_agentengine import AgentBuilderApp

    client = _make_client()

    log(f"Updating Agent Engine: {resource_name}")

    local_agent = AgentBuilderApp()

    # Retrieve the existing instance then update
    remote_agent = client.agent_engines.get(resource_name)
    remote_agent.update(
        agent=local_agent,
        config={
            "requirements":   REQUIREMENTS,
            "extra_packages": EXTRA_PACKAGES,
            "display_name":   DISPLAY_NAME,
            "staging_bucket": STAGING_BUCKET,
        },
    )

    log(f"Update complete: {resource_name}")
    return resource_name


def save_deploy_info(resource_name: str):
    info = {
        "resource_name": resource_name,
        "project":       PROJECT_ID,
        "location":      LOCATION,
    }
    with open(".google_agent_engine_deploy.json", "w") as f:
        json.dump(info, f, indent=2)
    log("Saved to .google_agent_engine_deploy.json")


def main():
    _check_prereqs()

    parser = argparse.ArgumentParser(description="Deploy agent engine to Google Agent Engine")
    parser.add_argument("--update", action="store_true",
                        help="Update an existing deployment instead of creating a new one")
    parser.add_argument("--resource-name", default=None,
                        help="Resource name of existing engine (required with --update)")
    args = parser.parse_args()

    print("\n" + "═" * 60)
    print("  Google Agent Engine Deployment")
    print(f"  Project  : {PROJECT_ID}")
    print(f"  Location : {LOCATION}")
    print("═" * 60 + "\n")

    if args.update:
        resource_name = args.resource_name
        if not resource_name:
            try:
                with open(".google_agent_engine_deploy.json") as f:
                    resource_name = json.load(f)["resource_name"]
                log(f"Loaded resource_name from .google_agent_engine_deploy.json: {resource_name}")
            except FileNotFoundError:
                print("[deploy-google] ERROR: --resource-name required with --update (or deploy once first)")
                sys.exit(1)
        resource_name = update_deployment(resource_name)
    else:
        resource_name = create_deployment()

    save_deploy_info(resource_name)

    engine_id  = resource_name.split("/")[-1]
    invoke_url = f"https://{LOCATION}-aiplatform.googleapis.com/v1/{resource_name}:query"

    print("\n" + "═" * 60)
    print("  DEPLOYMENT COMPLETE")
    print("═" * 60)
    print(f"  Resource  : {resource_name}")
    print(f"  Engine ID : {engine_id}")
    print(f"  Invoke URL: {invoke_url}")
    print()
    print("  The UI will use this engine automatically — just select")
    print("  'Google Agent Engine' from the Deploy dropdown.")
    print("═" * 60 + "\n")


if __name__ == "__main__":
    main()
