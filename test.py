import asyncio
import aiohttp
import time
import random
from faker import Faker

fake = Faker()

# --- Configuration ---
URL = "http://localhost:5174/api/invoke/ag_rcm_001"
TOTAL_REQUESTS = 1000
CONCURRENT_LIMIT = 50
CHANCE_OF_FAILURE = 0.025  # 2.5% chance to send a "bad" payload

PAYERS = ["BCBS", "Aetna", "UnitedHealth", "Cigna", "Humana", "Medicare"]

def generate_payload():
    """Generates either a valid or a broken payload."""
    
    # 1. Standard Valid Payload
    valid_data = {
        "payload": {
            "docs": [f"claim_{fake.random_number(digits=5)}.pdf"],
            "patient_id": f"PAT_{fake.random_int(min=1000, max=9999)}",
            "payer_id": random.choice(PAYERS)
        }
    }

    # 2. Inject Error (2-3% of the time)
    if random.random() < CHANCE_OF_FAILURE:
        error_type = random.choice(['missing_key', 'wrong_type', 'empty_body'])
        
        if error_type == 'missing_key':
            del valid_data["payload"]["patient_id"] # Missing required field
        elif error_type == 'wrong_type':
            valid_data["payload"]["docs"] = "not_a_list.pdf" # Should be a list
        elif error_type == 'empty_body':
            valid_data = {} # Completely empty JSON
            
    return valid_data

async def send_request(session, semaphore):
    async with semaphore:
        payload = generate_payload()
        try:
            async with session.post(URL, json=payload) as response:
                return response.status
        except Exception:
            return "ConnectionError"

async def main():
    semaphore = asyncio.Semaphore(CONCURRENT_LIMIT)
    async with aiohttp.ClientSession() as session:
        tasks = [send_request(session, semaphore) for _ in range(TOTAL_REQUESTS)]
        
        print(f"🚀 Dispatching {TOTAL_REQUESTS} requests...")
        start_time = time.perf_counter()
        
        results = await asyncio.gather(*tasks)
        
        # --- Results Analysis ---
        duration = time.perf_counter() - start_time
        success = results.count(200)
        errors_4xx = len([r for r in results if isinstance(r, int) and 400 <= r < 500])
        errors_5xx = len([r for r in results if isinstance(r, int) and r >= 500])
        other = TOTAL_REQUESTS - (success + errors_4xx + errors_5xx)

        print(f"\n--- Load Test Results ---")
        print(f"Total Time:      {duration:.2f}s")
        print(f"Success (200):   {success}")
        print(f"Client Errs(4xx): {errors_4xx}  <-- Target ~25ish")
        print(f"Server Errs(5xx): {errors_5xx}")
        print(f"Conn Failures:   {other}")

if __name__ == "__main__":
    asyncio.run(main())