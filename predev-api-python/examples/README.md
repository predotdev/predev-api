# Pre.dev API Examples

## Setup

```bash
pip install predev-api
```

Create an API key at [pre.dev/projects/integrations](https://pre.dev/projects/integrations) (it starts with `pdk_`), then set it:

```bash
export PREDEV_API_KEY="your_api_key_here"
```

## Examples

### 1. Fast Sync Spec

```python
import os
from predev_api import PredevAPI

predev = PredevAPI(api_key=os.environ.get("PREDEV_API_KEY"))

result = predev.fast_spec(
    input_text="Build a task management app"
)

print(result)
```

### 2. Deep Sync Spec

```python
import os
from predev_api import PredevAPI

predev = PredevAPI(api_key=os.environ.get("PREDEV_API_KEY"))

result = predev.deep_spec(
    input_text="Build a healthcare platform"
)

print(result)
```

### 3. Fast Async Spec with Status Polling

```python
import os
import time
from predev_api import PredevAPI

predev = PredevAPI(api_key=os.environ.get("PREDEV_API_KEY"))

result = predev.fast_spec_async(
    input_text="Build an e-commerce platform"
)

print(f"Spec ID: {result.specId}")

while True:
    status = predev.get_spec_status(result.specId)
    print(f"Status: {status.get('status')}")
    print(f"Credits Used: {status.get('creditsUsed')}")  # Real-time credit accumulation

    if status.get("status") == "completed":
        print("Spec completed!")
        print(f"Total Credits Used: {status.get('creditsUsed')}")
        break

    time.sleep(2)
```

### 4. Deep Async Spec with Status Polling

```python
import os
import time
from predev_api import PredevAPI

predev = PredevAPI(api_key=os.environ.get("PREDEV_API_KEY"))

result = predev.deep_spec_async(
    input_text="Build a comprehensive fintech platform"
)

print(f"Spec ID: {result.specId}")

while True:
    status = predev.get_spec_status(result.specId)
    print(f"Status: {status.get('status')}")
    print(f"Credits Used: {status.get('creditsUsed')}")  # Real-time credit accumulation

    if status.get("status") == "completed":
        print("Spec completed!")
        print(f"Total Credits Used: {status.get('creditsUsed')}")
        break

    time.sleep(2)
```
