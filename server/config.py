"""
config.py
=========
Single source of truth for environment loading across all agent files.

Every other file does:
    from config import settings, get_boto3_client

This module:
  - Loads .env from the project root via python-dotenv
  - Validates required variables are present
  - Exposes a Settings dataclass with typed accessors
  - Provides get_boto3_client() so AWS credentials are configured once

Your .env file (never commit this):
    AWS_ACCESS_KEY_ID=...
    AWS_SECRET_ACCESS_KEY=...
    AWS_SESSION_TOKEN=...        # only needed for temporary/SSO credentials
    AWS_REGION=ap-southeast-1
    AGENT_FLOW_FILE=rcm_flow.json
    BEDROCK_MODEL_ID=anthropic.claude-3-5-sonnet-20241022-v2:0
    LOG_LEVEL=INFO
"""

import os
import sys
import boto3
from dataclasses import dataclass, field
from pathlib import Path

# ── Load .env before anything else reads os.environ ───────────────
try:
    from dotenv import load_dotenv

    # Walk up from this file's directory until we find a .env
    _here = Path(__file__).resolve().parent
    _env_path = None
    for _candidate in [_here / ".env", _here.parent / ".env"]:
        if _candidate.exists():
            _env_path = _candidate
            break

    if _env_path:
        load_dotenv(dotenv_path=_env_path, override=False)
        print(f"[config] Loaded .env from {_env_path}")
    else:
        # Fall back to default dotenv search (walks up from cwd)
        load_dotenv(override=False)
        print("[config] Loaded .env from working directory")

except ImportError:
    print("[config] WARNING: python-dotenv not installed — reading raw os.environ only")
    print("[config]   Install with: pip install python-dotenv")


# ── Settings dataclass ────────────────────────────────────────────

@dataclass
class Settings:
    """
    Typed configuration loaded from environment variables.
    All values are read once at import time.
    """

    # AWS credentials — read from env, never hardcoded
    aws_access_key_id:     str = field(default_factory=lambda: os.environ.get("AWS_ACCESS_KEY_ID", ""))
    aws_secret_access_key: str = field(default_factory=lambda: os.environ.get("AWS_SECRET_ACCESS_KEY", ""))
    aws_session_token:     str = field(default_factory=lambda: os.environ.get("AWS_SESSION_TOKEN", ""))
    aws_region:            str = field(default_factory=lambda: os.environ.get("AWS_REGION", "ap-southeast-1"))

    # Agent engine config
    agent_flow_file:  str = field(default_factory=lambda: os.environ.get("AGENT_FLOW_FILE", "rcm_flow.json"))
    bedrock_model_id: str = field(default_factory=lambda: os.environ.get(
        "BEDROCK_MODEL_ID", "apac.anthropic.claude-3-haiku-20240307-v1:0"))
    log_level:        str = field(default_factory=lambda: os.environ.get("LOG_LEVEL", "INFO"))

    def validate(self) -> "Settings":
        """
        Raise early with a clear message if required vars are missing.
        Call this explicitly if you want strict startup validation.
        """
        missing = []
        if not self.aws_access_key_id:
            missing.append("AWS_ACCESS_KEY_ID")
        if not self.aws_secret_access_key:
            missing.append("AWS_SECRET_ACCESS_KEY")
        if not self.aws_region:
            missing.append("AWS_REGION")
        if missing:
            raise EnvironmentError(
                f"Missing required environment variables: {missing}\n"
                f"Make sure your .env file exists and contains these keys."
            )
        return self

    def masked(self) -> dict:
        """Return a loggable dict with secrets masked."""
        return {
            "aws_access_key_id":     self.aws_access_key_id[:8] + "****" if self.aws_access_key_id else "NOT SET",
            "aws_secret_access_key": "****" if self.aws_secret_access_key else "NOT SET",
            "aws_session_token":     "SET" if self.aws_session_token else "NOT SET",
            "aws_region":            self.aws_region,
            "agent_flow_file":       self.agent_flow_file,
            "bedrock_model_id":      self.bedrock_model_id,
            "log_level":             self.log_level,
        }


# Module-level singleton — import this everywhere
settings = Settings()


# ── boto3 session factory ─────────────────────────────────────────

def _make_session() -> boto3.Session:
    """
    Build a boto3 Session from settings.
    Credentials come from the .env-populated environment,
    which boto3 reads automatically via its credential chain.
    We pass them explicitly here so the source is unambiguous.
    """
    kwargs = {
        "region_name":            settings.aws_region,
        "aws_access_key_id":      settings.aws_access_key_id or None,
        "aws_secret_access_key":  settings.aws_secret_access_key or None,
    }
    if settings.aws_session_token:
        kwargs["aws_session_token"] = settings.aws_session_token
    return boto3.Session(**{k: v for k, v in kwargs.items() if v is not None})


# Shared session — created once, reused by all get_boto3_client() calls
_session: boto3.Session | None = None


def get_boto3_client(service_name: str, region: str = None) -> boto3.client:
    """
    Get a boto3 client for any AWS service using the configured credentials.

    Args:
        service_name: e.g. "bedrock-runtime", "s3", "iam",
                      "bedrock-agentcore", "bedrock-agentcore-control"
        region:       Override region (defaults to settings.aws_region)

    Usage:
        from config import get_boto3_client
        client = get_boto3_client("bedrock-runtime")
    """
    global _session
    if _session is None:
        _session = _make_session()
    return _session.client(service_name, region_name=region or settings.aws_region)


# ── Quick sanity check (run directly to test your .env) ──────────

if __name__ == "__main__":
    print("\n[config] Settings loaded:")
    for k, v in settings.masked().items():
        print(f"  {k:<28} = {v}")

    print("\n[config] Testing boto3 connection ...")
    try:
        sts = get_boto3_client("sts")
        identity = sts.get_caller_identity()
        print(f"  Account  : {identity['Account']}")
        print(f"  User ARN : {identity['Arn']}")
        print("\n[config] AWS credentials valid.")
    except Exception as e:
        print(f"\n[config] AWS connection failed: {e}")
        sys.exit(1)