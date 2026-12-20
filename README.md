# Relay Central client

[HelloCrew for pickup](docs/hosts.md#hellocrew-for-pickup) and [HelloCrew for estimates](docs/hosts.md#hellocrew-for-estimates) connect approved locations in Codex. Use the public `hellocrew` command without an organization login.

Use your organization token to configure Relay Central, retrieve records, update the Work Queue and read campaign analytics. The CLI and MCP server discover operation names, arguments and minimum roles from the Central installation you log in to. [Production OpenAPI](https://central.hellocrew.ai/openapi/agent.json)

## Install and sign in

Choose your app for a copyable setup prompt.

| Where you work | Setup guides |
| --- | --- |
| Desktop and personal apps | [Grok Bot](https://docs.hellocrew.ai/clients/grok-bot/) · [Meta Muse (personal)](https://docs.hellocrew.ai/clients/muse-personal/) · [Claude Desktop](https://docs.hellocrew.ai/clients/claude-desktop/) · [ChatGPT Desktop](https://docs.hellocrew.ai/clients/chatgpt-desktop/) |
| Coding agents | [Codex](https://docs.hellocrew.ai/clients/codex/) · [Claude Code](https://docs.hellocrew.ai/clients/claude/) · [Grok Build](https://docs.hellocrew.ai/clients/grok/) · [Muse Code](https://docs.hellocrew.ai/clients/muse/) |
| Terminal and other MCP hosts | [CLI](https://docs.hellocrew.ai/clients/cli/) · [MCP](https://docs.hellocrew.ai/clients/mcp/) |

For CLI and local MCP setups, use Node.js 22 or newer, Git and a user-writable npm installation. Start in an empty directory you can keep. The following commands install the reviewed v1.2.0 release. Each command must succeed before you continue. Grok Bot needs its own secure connector setup on its shared computer. Personal Muse can use a Custom Connector with a credential restricted to Central. [Host-specific instructions](docs/hosts.md)

```sh
mkdir relay-central-client &&
cd relay-central-client &&
git init &&
git remote add origin https://github.com/Principia-Labs-Org/relay-central-client.git &&
git fetch --depth 1 origin refs/tags/v1.2.0 &&
git checkout --detach FETCH_HEAD &&
npm ci --ignore-scripts &&
npm link --ignore-scripts &&
relay-central --version
```

Check that your host resolves `relay-central` to this checkout and that the version is **1.2.0**. An existing checkout or executable with a different version needs its own clean install.

For customer requests, stop here and use [HelloCrew for pickup](docs/hosts.md#hellocrew-for-pickup) or [HelloCrew for estimates](docs/hosts.md#hellocrew-for-estimates). Your assistant can open a store link once without installing this package if it can make HTTP requests.

For staff access, sign in to your organization.

```sh
relay-central login --origin https://central.hellocrew.ai
relay-central whoami
```

Get your existing organization API token from the person who provisioned your HelloCrew account or your organization's secret manager. Use your own terminal under the OS account that will launch the host, with `CENTRAL_ORIGIN` and `CENTRAL_TOKEN` unset so login uses the hidden prompt. Login verifies the token with `staffMe`, replaces this OS user’s saved account and reports the organization and role. Check both before continuing and reconnect existing host sessions after switching accounts. Production is the default origin. Use your staging origin to select staging.

For a token provided by a secret manager or a protected file, use stdin.

```sh
relay-central login --origin https://staging.central.hellocrew.ai --token-stdin < /private/path/to/token
```

The client stores one origin and token together under `$XDG_CONFIG_HOME/relay-central-client/credentials.json` (default `~/.config/relay-central-client/credentials.json`). If set, `XDG_CONFIG_HOME` must be an absolute path. On POSIX systems the client creates a mode 0700 directory and a mode 0600 file. On Windows use a profile or configuration directory accessible only to your account. `relay-central logout` removes the local file. Token revocation belongs to Central. For ephemeral automation, supply both `CENTRAL_ORIGIN` and `CENTRAL_TOKEN` in the process environment. Both values must be set together, including when `--origin` is supplied with an environment token. They take precedence over the saved login.

## Use the CLI

```sh
relay-central tools
relay-central describe staffWorkQueue
relay-central call staffWorkQueue --json '{"view":"new","limit":5}'
relay-central call campaigns
relay-central call getCampaignMetrics --json '{"id":"<campaign-id>","limit":100}'
```

Commands return JSON on stdout. Failures use stderr and a nonzero exit code. Pass path and query fields by their published names. Put the JSON request payload under `body`. Use `--json -` to read arguments from a pipe or file.

For example, an administrator can change the Work Queue time zone by reading the organization settings, confirming the intended change and using the revision just read.

```sh
relay-central call getOrganizationConfiguration
# Substitute the revision you just read for 7.
relay-central call updateOrganizationConfiguration --json '{"body":{"expected_revision":7,"work_queue_timezone":"UTC"}}'
relay-central call getOrganizationConfiguration
```

On HTTP 409, reload the record and reassess the change. For a lost write response, check the saved state before retrying. When editing phone, intake or campaign configuration, preserve the other fields required by the operation. Use `relay-central describe <operationId>` for the arguments and required revision. [Public organization API schema](https://central.hellocrew.ai/openapi/agent.json)

## Use it with an agent

Install the host plugin after signing in. Codex, Claude Code, Grok Build and Muse Code share the same server executable and login. [Host installation and verification](docs/hosts.md)

For an MCP host with a custom stdio server setting, use command `relay-central` and argument `mcp`. Make sure the host can find the installed executable on its PATH. The server reads the token in its own process. The model sees operation arguments and results. Reconnect the host after switching accounts or changing roles.

The CLI includes an MCP client for inspecting or calling the same tools through the stdio protocol.

```sh
relay-central mcp list
relay-central mcp call staffMe
relay-central mcp call staffWorkQueue --json '{"view":"new","limit":5}'
```

The publication and regression workflow uses the installed package against disposable Central and PostgreSQL. [Run the tests](docs/testing.md)

The two-organization release tests cover the CLI, MCP, Codex, Claude Code, Grok Build and Muse Code. Organization A can update its campaign. Central returns HTTP 404 for A's read and revision-valid edit of B's campaign, and B's own token confirms its record and revision are intact. The four desktop and personal app guides describe vendor-documented connection methods. Signed-in end-to-end checks in those four interfaces are pending. [Tenant isolation evidence and reproduction](https://github.com/Principia-Labs-Org/relay-central-client/blob/37a54d41bc6e8a69cf6c24d87ea5a7eb2dc89ad2/test/evidence/README.md)
