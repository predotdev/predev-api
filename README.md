# pre.dev API Client Libraries

Official client libraries for the [Pre.dev Architect API](https://docs.pre.dev) in Python and Node.js/TypeScript.

Generate comprehensive software specifications using AI-powered analysis with a simple, consistent API across both languages.

## 📦 Packages

This repository contains two client libraries with matching APIs:

### Python Package (`predev-api-python/`)

Python client for the Pre.dev Architect API with full type hints support.

**Quick Start:**
```python
from predev_api import PredevAPI

predev = PredevAPI(api_key="your_api_key")
result = predev.fast_spec("Build a task management app")
```

[📖 Python Documentation](./predev-api-python/README.md)

### Node.js/TypeScript Package (`predev-api-node/`)

Modern TypeScript/Node.js client using ES6+ modules with full type definitions.

**Quick Start:**
```typescript
import { PredevAPI } from 'predev-api';

const predev = new PredevAPI({ apiKey: 'your_api_key' });
const result = await predev.fastSpec({ input: 'Build a task management app' });
```

[📖 Node.js Documentation](./predev-api-node/README.md)

## 🚀 Features

Both libraries provide:

- **Build with the agent** (`client.agent`): create a project from a prompt, stream the agent's work, build the plan, check status and credits
- **Fast Spec Generation**: Comprehensive specifications quickly - perfect for MVPs and prototypes
- **Deep Spec Generation**: Ultra-detailed specifications for complex systems with enterprise-grade depth
- **Async Spec Generation**: Non-blocking async methods for long-running requests
- **Status Tracking**: Check the status of async specification generation requests
- **One Key for Everything**: a personal `pdk_` API key authenticates every endpoint
- **Type Safety**: Full type hints (Python) and TypeScript definitions (Node.js)
- **Direct Spec Data**: JSON + markdown payloads returned inline alongside S3 URLs
- **Error Handling**: Custom exceptions for different error scenarios
- **Modern Conventions**: Latest language features and best practices

## 🔑 Authentication

Create an API key at [pre.dev/projects/integrations](https://pre.dev/projects/integrations). Keys are personal and start with `pdk_`; signing in with `predev login` or through MCP OAuth also issues one. Pass it as `api_key` (Python) or `apiKey` (Node.js), and the client sends it as `Authorization: Bearer <key>`. Org-wide keys are no longer accepted.

### Rotating and revoking keys

On the [Integrations page](https://pre.dev/projects/integrations) you can create and name keys, rotate a key (optionally keeping the old secret working for a short overlap while your apps switch), and revoke a key, which stops it at once. From the CLI, use `predev keys rotate` and `predev keys revoke`.

## 📚 API Endpoints

### Fast Spec

Generate comprehensive specifications quickly with balanced depth and speed.

**Python:**
```python
result = predev.fast_spec(
    input_text="Your project description"
)
```

**TypeScript:**
```typescript
const result = await predev.fastSpec({
  input: "Your project description"
});
```

### Deep Spec

Generate ultra-detailed specifications for complex systems with comprehensive analysis.

**Python:**
```python
result = predev.deep_spec(
    input_text="Your complex project description"
)
```

**TypeScript:**
```typescript
const result = await predev.deepSpec({
  input: "Your complex project description"
});
```

### Async Spec Generation

Generate specifications asynchronously for long-running requests.

**Python:**
```python
# Fast spec async
result = predev.fast_spec_async(
    input_text="Your project description"
)
# Returns: AsyncResponse with specId

# Deep spec async
result = predev.deep_spec_async(
    input_text="Your complex project description"
)
# Returns: AsyncResponse with specId
```

**TypeScript:**
```typescript
// Fast spec async
const result = await predev.fastSpecAsync({
  input: "Your project description"
});
// Returns: AsyncResponse with specId

// Deep spec async
const result = await predev.deepSpecAsync({
  input: "Your complex project description"
});
// Returns: AsyncResponse with specId
```

### Get Spec Status

Check the status of an async specification generation request.

**Python:**
```python
status = predev.get_spec_status("spec_id")
```

**TypeScript:**
```typescript
const status = await predev.getSpecStatus("spec_id");
```

### Build with the agent

```typescript
const { projectId } = await predev.agent.createProject({ prompt: 'A habit tracker' });
for await (const ev of predev.agent.stream(projectId)) {
  if (ev.event === 'message.delta') process.stdout.write(ev.data.delta);
}
await predev.agent.buildNext(projectId);
console.log(await predev.agent.status(projectId));
```

```python
project_id = predev.agent.create_project("A habit tracker")["projectId"]
for event in predev.agent.stream(project_id):
    if event["event"] == "message.delta":
        print(event["data"]["delta"], end="")
predev.agent.build_next(project_id)
print(predev.agent.status(project_id))
```

Methods: `createProject` / `create_project`, `send`, `stream`, `buildNext` / `build_next`, `buildAll` / `build_all`, `status`, `stop`. See each package README.

## 🚢 Releasing

Releases publish from CI (`.github/workflows/release.yml`) when a `v*` tag is pushed:

1. Bump the version in `predev-api-node/package.json`, `predev-api-python/setup.py` and `predev-api-python/predev_api/__init__.py` (all three must match), merge to `main`.
2. Tag the merge commit and push the tag: `git tag v1.2.0 && git push origin v1.2.0`.
3. The workflow checks the tag matches all three versions, runs `make check`, then publishes `predev-api` to npm (with provenance) and to PyPI.

Repo secrets: `NPM_TOKEN` (npm automation token for `predev-api`) and `PYPI_API_TOKEN` (PyPI API token scoped to `predev-api`). `scripts/deploy.sh` remains for manual releases.

## 📖 Documentation

- [Pre.dev API Documentation](https://docs.pre.dev)
- [Python Package README](./predev-api-python/README.md)
- [Node.js Package README](./predev-api-node/README.md)

## 💡 Examples

Both packages include comprehensive examples in their respective `examples/` directories:

### Python Examples
```bash
cd predev-api-python
export PREDEV_API_KEY="your_api_key"
python examples/fast_spec_example.py
python examples/deep_spec_example.py
python examples/get_status_example.py
```

### TypeScript Examples
```bash
cd predev-api-node
export PREDEV_API_KEY="your_api_key"
npm run build
npx tsx examples/fastSpecExample.ts
npx tsx examples/deepSpecExample.ts
npx tsx examples/getStatusExample.ts
```

## 🔗 Links

- [Pre.dev Website](https://pre.dev)
- [API Documentation](https://docs.pre.dev)
- [Create an API Key](https://pre.dev/projects/integrations)
