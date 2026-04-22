"""
deploy_agentcore.py
===================
Packages the agent engine and flow JSON into a zip,
uploads it to S3, and creates (or updates) an AgentCore Runtime.

This gives you a microVM-backed agent endpoint in ~2 minutes.

Usage:
    python deploy_agentcore.py                        # create new runtime
    python deploy_agentcore.py --update               # update existing runtime
    python deploy_agentcore.py --runtime-arn <arn>    # update specific runtime

Prerequisites:
    pip install boto3 bedrock-agentcore bedrock-agentcore-starter-toolkit
    AWS credentials configured (needs bedrock:*, s3:*, iam:* permissions)

What this script does:
    1. Creates an IAM execution role for the runtime (if not exists)
    2. Creates an S3 bucket for the deployment package (if not exists)
    3. Zips: main.py + agent_engine.py + agent_flow.json + requirements.txt
    4. Uploads zip to S3
    5. Calls CreateAgentRuntime (or UpdateAgentRuntime) via boto3
    6. Polls until the runtime is READY
    7. Prints the runtime ARN and endpoint ARN for invoking
"""

import argparse
import boto3
import json
import sys
sys.path.insert(0, "..")
from config import settings, get_boto3_client
import os
import subprocess
import sys
import time
import zipfile
import tempfile

# ── Config — edit these ────────────────────────────────────────────────────────
REGION        = settings.aws_region
ACCOUNT_ID    = get_boto3_client("sts").get_caller_identity()["Account"]
RUNTIME_NAME  = "agent_engine"
S3_BUCKET     = f"agentcore-deploy-{ACCOUNT_ID}-{REGION}"
S3_KEY        = "packages/agent_engine.zip"
ROLE_NAME     = "AgentCoreRuntimeRole"
FLOW_FILE     = "rcm_flow.json"

# Files to include in the deployment zip
DEPLOY_FILES  = [
    "main.py",
    "agent_engine.py",
    "utils.py",
    "config.py",
    "rcm_flow.json",
    "requirements.txt",
]
# ──────────────────────────────────────────────────────────────────────────────


def log(msg: str):
    print(f"[deploy] {msg}")


# ── Step 1: IAM role ───────────────────────────────────────────────────────────

TRUST_POLICY = json.dumps({
    "Version": "2012-10-17",
    "Statement": [{
        "Effect": "Allow",
        "Principal": {"Service": "bedrock-agentcore.amazonaws.com"},
        "Action": "sts:AssumeRole"
    }]
})

PERMISSION_POLICY = json.dumps({
    "Version": "2012-10-17",
    "Statement": [
        {
            "Sid": "BedrockAccess",
            "Effect": "Allow",
            "Action": ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"],
            "Resource": "*"
        },
        {
            "Sid": "CloudWatchLogs",
            "Effect": "Allow",
            "Action": ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"],
            "Resource": "*"
        },
        {
            "Sid": "S3ReadDeployment",
            "Effect": "Allow",
            "Action": ["s3:GetObject"],
            "Resource": f"arn:aws:s3:::{S3_BUCKET}/*"
        }
    ]
})


def ensure_iam_role() -> str:
    iam = get_boto3_client("iam")
    try:
        role = iam.get_role(RoleName=ROLE_NAME)
        role_arn = role["Role"]["Arn"]
        log(f"IAM role already exists: {role_arn}")
    except iam.exceptions.NoSuchEntityException:
        log(f"Creating IAM role: {ROLE_NAME}")
        role = iam.create_role(
            RoleName=ROLE_NAME,
            AssumeRolePolicyDocument=TRUST_POLICY,
            Description="Execution role for AgentCore  agent runtime",
        )
        iam.put_role_policy(
            RoleName=ROLE_NAME,
            PolicyName="AgentCorePolicy",
            PolicyDocument=PERMISSION_POLICY,
        )
        role_arn = role["Role"]["Arn"]
        log(f"IAM role created: {role_arn}")
        log("Waiting 10s for IAM propagation ...")
        time.sleep(10)
    return role_arn


# ── Step 2: S3 bucket ──────────────────────────────────────────────────────────

def ensure_s3_bucket():
    s3 = get_boto3_client("s3")
    try:
        s3.head_bucket(Bucket=S3_BUCKET)
        log(f"S3 bucket exists: {S3_BUCKET}")
    except Exception:
        log(f"Creating S3 bucket: {S3_BUCKET}")
        if REGION == "us-east-1":
            s3.create_bucket(Bucket=S3_BUCKET)
        else:
            s3.create_bucket(
                Bucket=S3_BUCKET,
                CreateBucketConfiguration={"LocationConstraint": REGION},
            )
        s3.put_bucket_versioning(
            Bucket=S3_BUCKET,
            VersioningConfiguration={"Status": "Enabled"},
        )
        log(f"S3 bucket created: {S3_BUCKET}")


# ── Step 3: Build deployment zip ───────────────────────────────────────────────

def build_zip() -> str:
    """
    Creates a zip file containing:
      - All DEPLOY_FILES from the current directory
      - Python dependencies installed for arm64 Linux (AgentCore Runtime architecture)

    Returns the path to the created zip file.
    """
    zip_path = os.path.join(tempfile.mkdtemp(), "deployment_package.zip")
    deps_dir = os.path.join(tempfile.mkdtemp(), "deps")

    log("Installing arm64-compatible dependencies ...")
    # AgentCore Runtime runs on arm64 Linux — must cross-compile
    subprocess.run([
        "pip", "install",
        "--platform", "manylinux2014_aarch64",
        "--implementation", "cp",
        "--python-version", "3.11",
        "--only-binary=:all:",
        "--target", deps_dir,
        "-r", "requirements.txt",
    ], check=True, capture_output=True)

    def _should_exclude(path: str) -> bool:
        """Return True for paths that must NOT be in the deployment zip."""
        parts = path.replace("\\", "/").split("/")
        return any(
            p in ("__pycache__", ".pytest_cache", ".mypy_cache") or
            p.endswith(".dist-info") or
            p.endswith(".egg-info")
            for p in parts
        ) or path.endswith((".pyc", ".pyo", ".pyd"))

    log(f"Building zip: {zip_path}")
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        # Add dependencies (skip cache / dist-info directories)
        for root, dirs, files in os.walk(deps_dir):
            # Prune dirs in-place so os.walk doesn't descend into them
            dirs[:] = [
                d for d in dirs
                if d not in ("__pycache__", ".pytest_cache")
                and not d.endswith((".dist-info", ".egg-info"))
            ]
            for fname in files:
                full = os.path.join(root, fname)
                arcname = os.path.relpath(full, deps_dir)
                if not _should_exclude(arcname):
                    zf.write(full, arcname)
        # Add source files
        for fname in DEPLOY_FILES:
            if os.path.exists(fname):
                zf.write(fname, fname)
                log(f"  + {fname}")
            else:
                log(f"  [WARN] {fname} not found — skipping")

    size_mb = os.path.getsize(zip_path) / (1024 * 1024)
    log(f"Zip built: {zip_path}  ({size_mb:.1f} MB)")
    return zip_path


# ── Step 4: Upload to S3 ───────────────────────────────────────────────────────

def upload_zip(zip_path: str) -> str:
    s3 = get_boto3_client("s3")
    log(f"Uploading to s3://{S3_BUCKET}/{S3_KEY} ...")
    s3.upload_file(zip_path, S3_BUCKET, S3_KEY)
    s3_uri = f"s3://{S3_BUCKET}/{S3_KEY}"
    log(f"Uploaded: {s3_uri}")
    return s3_uri


# ── Step 5: Create / Update AgentCore Runtime ──────────────────────────────────

def _s3_uri_to_parts(s3_uri: str) -> tuple[str, str]:
    """Parse s3://bucket/prefix/key → (bucket, prefix/key)"""
    path = s3_uri.removeprefix("s3://")
    bucket, _, prefix = path.partition("/")
    return bucket, prefix


def create_runtime(role_arn: str, s3_uri: str) -> dict:
    client = get_boto3_client("bedrock-agentcore-control")
    log(f"Creating AgentCore Runtime: {RUNTIME_NAME}")

    bucket, prefix = _s3_uri_to_parts(s3_uri)

    response = client.create_agent_runtime(
        agentRuntimeName    = RUNTIME_NAME,
        description         = "Generic  agent engine — executes any flow JSON in an isolated microVM",
        agentRuntimeArtifact = {
            "codeConfiguration": {
                "code": {
                    "s3": {
                        "bucket": bucket,
                        "prefix": prefix,
                    }
                },
                "runtime":    "PYTHON_3_11",
                "entryPoint": ["main.py"],
            }
        },
        roleArn = role_arn,
        networkConfiguration = {
            "networkMode": "PUBLIC"   # change to VPC for production with VPC config
        },
    )

    runtime_arn  = response["agentRuntimeArn"]
    endpoint_arn = response.get("agentRuntimeEndpointArn", "")
    log(f"Runtime ARN  : {runtime_arn}")
    log(f"Endpoint ARN : {endpoint_arn}")
    return response


def update_runtime(runtime_arn: str, s3_uri: str) -> dict:
    client = get_boto3_client("bedrock-agentcore-control")
    log(f"Updating runtime: {runtime_arn}")

    # Fetch current config so we can pass required fields unchanged
    current = client.get_agent_runtime(agentRuntimeId=runtime_arn.split("/")[-1])
    role_arn = current["roleArn"]
    network  = current["networkConfiguration"]

    bucket, prefix = _s3_uri_to_parts(s3_uri)

    response = client.update_agent_runtime(
        agentRuntimeId       = runtime_arn.split("/")[-1],
        roleArn              = role_arn,
        networkConfiguration = network,
        agentRuntimeArtifact = {
            "codeConfiguration": {
                "code": {
                    "s3": {
                        "bucket": bucket,
                        "prefix": prefix,
                    }
                },
                "runtime":    "PYTHON_3_11",
                "entryPoint": ["main.py"],
            }
        },
    )
    log(f"Update status: {response.get('status', response.get('agentRuntimeStatus', '?'))}")
    return response


# ── Step 6: Poll until READY ───────────────────────────────────────────────────

def wait_ready(runtime_id: str, timeout: int = 600):
    client = get_boto3_client("bedrock-agentcore-control")
    log("Waiting for runtime to be READY ...")
    start = time.time()
    while time.time() - start < timeout:
        r = client.get_agent_runtime(agentRuntimeId=runtime_id)
        # Actual field name is "status" (not "agentRuntimeStatus")
        status = r.get("status", r.get("agentRuntimeStatus", "PENDING"))
        reason = r.get("failureReason", "")
        log(f"  status: {status}{f'  ({reason})' if reason else ''}")
        if status == "READY":
            return r
        if "FAILED" in status:
            raise RuntimeError(f"Runtime deployment failed: {status}\n  Reason: {reason}")
        time.sleep(15)
    raise TimeoutError("Runtime did not become READY within timeout")


# ── Main ───────────────────────────────────────────────────────────────────────

def main():
    parser = argparse.ArgumentParser(description="Deploy agent engine to AgentCore Runtime")
    parser.add_argument("--update", action="store_true",
                        help="Update an existing runtime instead of creating a new one")
    parser.add_argument("--runtime-arn", default=None,
                        help="ARN of existing runtime to update (required with --update)")
    parser.add_argument("--skip-zip", action="store_true",
                        help="Skip dependency install — just re-zip source files (faster for code-only changes)")
    args = parser.parse_args()

    print("\n" + "═" * 60)
    print("  AgentCore Runtime Deployment")
    print(f"  Region  : {REGION}")
    print(f"  Account : {ACCOUNT_ID}")
    print(f"  Runtime : {RUNTIME_NAME}")
    print("═" * 60 + "\n")

    role_arn = ensure_iam_role()
    ensure_s3_bucket()

    if args.skip_zip:
        # Quick re-zip without reinstalling deps
        zip_path = os.path.join(tempfile.mkdtemp(), "deployment_package.zip")
        with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
            for fname in DEPLOY_FILES:
                if os.path.exists(fname):
                    zf.write(fname, fname)
        log(f"Quick zip (source only): {zip_path}")
    else:
        zip_path = build_zip()

    s3_uri = upload_zip(zip_path)

    if args.update:
        if not args.runtime_arn:
            print("[deploy] ERROR: --runtime-arn required with --update")
            sys.exit(1)
        resp = update_runtime(args.runtime_arn, s3_uri)
        runtime_id = args.runtime_arn.split("/")[-1]
    else:
        resp = create_runtime(role_arn, s3_uri)
        runtime_id = resp["agentRuntimeArn"].split("/")[-1]

    ready_resp = wait_ready(runtime_id)

    runtime_arn = ready_resp.get("agentRuntimeArn")

    print("\n" + "═" * 60)
    print("  DEPLOYMENT COMPLETE")
    print("═" * 60)
    print(f"  Runtime ARN : {runtime_arn}")
    print()
    print("  Test with:")
    print(f"    python invoke_agentcore.py --scenario needs_fix --mock")
    print()
    print("  The UI will use this runtime automatically — just hit")
    print("  '⚙ AgentCore' in the Run tab and click ▶ Run Flow.")
    print("═" * 60 + "\n")

    # Save ARN for the invoke script and UI Node.js server
    with open(".agentcore_deploy.json", "w") as f:
        json.dump({
            "runtime_arn": runtime_arn,
            "region":      REGION,
        }, f, indent=2)
    log("Saved runtime ARN to .agentcore_deploy.json")


if __name__ == "__main__":
    main()