"""Generate the order domain's golden files from lyteboat-nano's Python engine.

Run from a lyteboat-nano checkout (master f70f151), writing into this directory:

    uv sync --no-install-project
    PYTHONPATH=src:examples .venv/bin/python <this file> <this directory>

Each scenario starts from a fresh runtime and an empty execution store, and runs its
steps in order. A step is one tool call as the model makes it, or one call of the
confirm, cancel, or status interface as the page makes it. Every step records the full
tool result (`content`), the text the model is given (`for_model`), and the tool's
events. Execution ids are random: a step names the one an earlier step returned as
`<execution:step-name>`, and the files carry the same placeholder. Clock values are
masked as `<time>`.

Two things in the files are Python's and are not expected to match byte for byte:
`for_model` is `json.dumps` text (`", "` and `": "` separators, floats as `8.0`), and
`value_digest` hashes Python's canonical JSON of the fetched value.
"""

from __future__ import annotations

import asyncio
import json
import re
import sys
import tempfile
from pathlib import Path
from typing import Any

import online_shop.ontology
from lyteboat_nano.core.ontology.ontology_agent_tools import (
    create_ontology_agent_tools,
    render_ontology_agent_guide,
)
from lyteboat_nano.core.ontology.ontology_domain_catalog import render_ontology_domain_catalog
from lyteboat_nano.core.ontology.ontology_execute_runner import OntologyExecuteRunner
from lyteboat_nano.core.ontology.ontology_runtime import load_ontology_runtime
from lyteboat_nano.core.storage.factory import build_ontology_execution_store
from lyteboat_nano.core.types import ToolCall

ONTOLOGY_ROOT = Path(online_shop.ontology.__file__).parent
DOMAINS = ["order"]
U001 = "U001"
U002 = "U002"
NO_USER = ""
SESSION_ID = "s1"
RUN_ID = "run1"
MASKED_TIME_KEYS = {"observed_at", "created_at", "updated_at"}
EXECUTION_REFERENCE = re.compile(r"^<execution:([\w-]+)>$")


def discover(name: str, query: str, user: str = U001) -> dict[str, Any]:
    return {"name": name, "tool": "ontology_discover", "arguments": {"query": query}, "user_id": user}


def query(name: str, user: str = U001, **arguments: Any) -> dict[str, Any]:
    return {"name": name, "tool": "ontology_query", "arguments": arguments, "user_id": user}


def execute(name: str, mode: str, user: str = U001, **arguments: Any) -> dict[str, Any]:
    return {
        "name": name, "tool": "ontology_execute",
        "arguments": {"mode": mode, **arguments}, "user_id": user,
    }


def interface(name: str, call: str, execution: str, user: str = U001) -> dict[str, Any]:
    """One call of the confirm, cancel, or status interface, which does not go through the model."""
    return {"name": name, "interface": call, "execution_id": execution, "user_id": user}


CANCEL_ORDER = "order.CancelOrder"
CANCEL_PARCELS = "order.CancelParcels"

SCENARIOS: dict[str, list[dict[str, Any]]] = {
    "discover": [
        discover("cancel", "取消"),
        discover("order", "订单"),
        discover("free-shipping-floor", "包邮 门槛"),
        discover("shipping-fee", "运费"),
        discover("parcel-shipped", "包裹 发货"),
        discover("alias-withdraw-order", "撤单"),
        discover("internal-rule-not-listed", "包裹都是这笔订单的"),
        discover("no-hit", "发票"),
        discover("empty-query", ""),
    ],
    "query-objects-and-links": [
        query("order-of-own", target="order.Order", subject_id="SO-1001"),
        query("order-of-another-user", target="order.Order", subject_id="SO-1003"),
        query("order-not-found", target="order.Order", subject_id="SO-9999"),
        query("order-without-subject-id", target="order.Order"),
        query("order-without-user", NO_USER, target="order.Order", subject_id="SO-1001"),
        query("buyer-me", target="order.Buyer", subject_id="me"),
        query("buyer-by-user-id", target="order.Buyer", subject_id="U001"),
        query("buyer-orders", target="order.Buyer.orders", subject_id="me"),
        query("buyer-orders-of-u002", U002, target="order.Buyer.orders", subject_id="me"),
        query("buyer-orders-without-user", NO_USER, target="order.Buyer.orders", subject_id="me"),
        query("order-parcels-one", target="order.Order.parcels", subject_id="SO-1001"),
        query("order-parcels-three", target="order.Order.parcels", subject_id="SO-1005"),
        query("order-parcels-not-fetched", target="order.Order.parcels", subject_id="SO-1004"),
        query("order-parcels-of-another-user", target="order.Order.parcels", subject_id="SO-1003"),
        query("parcel-of-own-order", target="order.Parcel", subject_id="PK-5001"),
        query("parcel-of-another-user", target="order.Parcel", subject_id="PK-5003"),
        query("parcel-not-found", target="order.Parcel", subject_id="PK-9999"),
        query("parcel-order", target="order.Parcel.order", subject_id="PK-5002"),
        query("link-not-in-catalog", target="order.Order.buyer", subject_id="SO-1001"),
    ],
    "query-calculations-rules-dictionary": [
        query("order-total", target="order.order_total", subject_id="SO-1002"),
        query("shipping-fee-charged", target="order.shipping_fee", subject_id="SO-1002"),
        query("shipping-fee-free", target="order.shipping_fee", subject_id="SO-1001"),
        query("shipping-fee-of-another-user", target="order.shipping_fee", subject_id="SO-1003"),
        query("shipping-fee-without-subject-id", target="order.shipping_fee"),
        query("no-parcel-shipped-accepts-with-notice", target="order.no_parcel_shipped", subject_id="SO-1002"),
        query("no-parcel-shipped-rejects", target="order.no_parcel_shipped", subject_id="SO-1001"),
        query("no-parcel-shipped-rejects-partly-shipped", target="order.no_parcel_shipped", subject_id="SO-1005"),
        query("no-parcel-shipped-unknown", target="order.no_parcel_shipped", subject_id="SO-1004"),
        query("no-parcel-shipped-of-another-user", target="order.no_parcel_shipped", subject_id="SO-1003"),
        query("no-parcel-shipped-as-buyer-of-closed-order", U002, target="order.no_parcel_shipped", subject_id="SO-1003"),
        query("order-still-open", target="order.order_still_open", subject_id="SO-1002"),
        query("guard-rule-queried", target="order.order_owned_by_actor", subject_id="SO-1001"),
        query("parcel-not-shipped-accepts", target="order.parcel_not_shipped", subject_id="PK-5002"),
        query("parcel-not-shipped-rejects", target="order.parcel_not_shipped", subject_id="PK-5004"),
        query("internal-rule", target="order.parcels_belong_to_order", subject_id="SO-1005", params={"parcels": ["PK-5005"]}),
        query("free-shipping-floor", target="order.FREE_SHIPPING_FLOOR"),
        query("free-shipping-floor-with-subject-id", target="order.FREE_SHIPPING_FLOOR", subject_id="SO-1001"),
        query("target-not-in-catalog", target="order.refund_amount", subject_id="SO-1001"),
        query("target-of-another-domain", target="billing.Invoice", subject_id="I-1"),
        query("target-is-action", target=CANCEL_ORDER, subject_id="SO-1002"),
        query("target-is-provider", target="order.DemoOrderSource", subject_id="SO-1002"),
        query("target-empty", target=""),
        query("params-not-an-object", target="order.order_total", subject_id="SO-1002", params="78"),
        query("params-not-needed", target="order.order_total", subject_id="SO-1002", params={"quantity": 5}),
    ],
    "query-find": [
        query("find-two-candidates", target="order.Order", find="杯"),
        query("find-one-candidate", target="order.Order", find="帆布"),
        query("find-only-another-users", target="order.Order", find="键盘"),
        query("find-nothing", target="order.Order", find="冰箱"),
        query("find-as-u002", U002, target="order.Order", find="键盘"),
        query("find-without-user", NO_USER, target="order.Order", find="杯"),
        query("find-on-object-without-find", target="order.Parcel", find="备货"),
        query("find-with-subject-id", target="order.Order", subject_id="SO-1001", find="杯"),
        query("find-on-calculation", target="order.order_total", find="杯"),
    ],
    "execute-validate": [
        execute("cancel-order-passes", "validate", action=CANCEL_ORDER, subject_id="SO-1002"),
        execute("cancel-order-passes-with-reason", "validate", action=CANCEL_ORDER, subject_id="SO-1002", params={"reason": "不想要了"}),
        execute("cancel-order-shipped", "validate", action=CANCEL_ORDER, subject_id="SO-1001"),
        execute("cancel-order-partly-shipped", "validate", action=CANCEL_ORDER, subject_id="SO-1005"),
        execute("cancel-order-parcels-not-fetched", "validate", action=CANCEL_ORDER, subject_id="SO-1004"),
        execute("cancel-order-of-another-user", "validate", action=CANCEL_ORDER, subject_id="SO-1003"),
        execute("cancel-order-closed", "validate", U002, action=CANCEL_ORDER, subject_id="SO-1003"),
        execute("cancel-order-not-found", "validate", action=CANCEL_ORDER, subject_id="SO-9999"),
        execute("cancel-order-without-user", "validate", NO_USER, action=CANCEL_ORDER, subject_id="SO-1002"),
        execute("cancel-order-unknown-param", "validate", action=CANCEL_ORDER, subject_id="SO-1002", params={"refund": True}),
        execute("cancel-order-reason-not-a-string", "validate", action=CANCEL_ORDER, subject_id="SO-1002", params={"reason": 5}),
        execute("cancel-order-params-not-an-object", "validate", action=CANCEL_ORDER, subject_id="SO-1002", params="不想要了"),
        execute("cancel-order-without-subject-id", "validate", action=CANCEL_ORDER),
        execute("action-not-in-catalog", "validate", action="order.RefundOrder", subject_id="SO-1002"),
        execute("action-empty", "validate", subject_id="SO-1002"),
        execute("action-is-a-rule", "validate", action="order.no_parcel_shipped", subject_id="SO-1002"),
        execute("mode-not-known", "refund", action=CANCEL_ORDER, subject_id="SO-1002"),
        execute("cancel-parcels-passes", "validate", action=CANCEL_PARCELS, subject_id="SO-1005", params={"parcels": ["PK-5005", "PK-5006"]}),
        execute("cancel-parcels-one-shipped", "validate", action=CANCEL_PARCELS, subject_id="SO-1005", params={"parcels": ["PK-5004", "PK-5005"]}),
        execute("cancel-parcels-of-another-order", "validate", action=CANCEL_PARCELS, subject_id="SO-1005", params={"parcels": ["PK-5002", "PK-5005"]}),
        execute("cancel-parcels-of-another-user", "validate", action=CANCEL_PARCELS, subject_id="SO-1005", params={"parcels": ["PK-5003"]}),
        execute("cancel-parcels-parcel-not-found", "validate", action=CANCEL_PARCELS, subject_id="SO-1005", params={"parcels": ["PK-9999"]}),
        execute("cancel-parcels-missing", "validate", action=CANCEL_PARCELS, subject_id="SO-1005"),
        execute("cancel-parcels-empty", "validate", action=CANCEL_PARCELS, subject_id="SO-1005", params={"parcels": []}),
        execute("cancel-parcels-not-a-list", "validate", action=CANCEL_PARCELS, subject_id="SO-1005", params={"parcels": "PK-5005"}),
        execute("cancel-parcels-given-objects", "validate", action=CANCEL_PARCELS, subject_id="SO-1005", params={"parcels": [{"id": "PK-5005"}]}),
    ],
    "execute-cancel-order-confirmed": [
        execute("submit", "submit", action=CANCEL_ORDER, subject_id="SO-1002", params={"reason": "不想要了"}),
        execute("status-while-pending", "status", execution_id="<execution:submit>"),
        execute("submit-again-in-the-same-turn", "submit", action=CANCEL_ORDER, subject_id="SO-1002", params={"reason": "不想要了"}),
        interface("status-by-another-user", "status", "<execution:submit>", U002),
        interface("confirm-by-another-user", "confirm", "<execution:submit>", U002),
        interface("confirm", "confirm", "<execution:submit>"),
        interface("confirm-again", "confirm", "<execution:submit>"),
        execute("status-after-confirm", "status", execution_id="<execution:submit>"),
        execute("cancel-after-confirm", "cancel", execution_id="<execution:submit>"),
        interface("status-after-confirm-by-interface", "status", "<execution:submit>"),
    ],
    "execute-cancel-parcels-cancelled": [
        execute("submit", "submit", action=CANCEL_PARCELS, subject_id="SO-1005", params={"parcels": ["PK-5005", "PK-5006"], "reason": "拍多了"}),
        execute("cancel-by-another-user", "cancel", U002, execution_id="<execution:submit>"),
        execute("cancel", "cancel", execution_id="<execution:submit>"),
        execute("cancel-again", "cancel", execution_id="<execution:submit>"),
        interface("confirm-after-cancel", "confirm", "<execution:submit>"),
        execute("status-after-cancel", "status", execution_id="<execution:submit>"),
    ],
    "execute-cancel-parcels-confirmed": [
        execute("submit", "submit", action=CANCEL_PARCELS, subject_id="SO-1005", params={"parcels": ["PK-5005", "PK-5006"]}),
        interface("confirm", "confirm", "<execution:submit>"),
    ],
    "execute-cancel-by-interface": [
        execute("submit", "submit", action=CANCEL_ORDER, subject_id="SO-1002"),
        interface("cancel", "cancel", "<execution:submit>"),
        interface("status-after-cancel", "status", "<execution:submit>"),
    ],
    "execute-submit-refused": [
        execute("order-shipped", "submit", action=CANCEL_ORDER, subject_id="SO-1001"),
        execute("order-parcels-not-fetched", "submit", action=CANCEL_ORDER, subject_id="SO-1004"),
        execute("order-of-another-user", "submit", action=CANCEL_ORDER, subject_id="SO-1003"),
        execute("order-not-found", "submit", action=CANCEL_ORDER, subject_id="SO-9999"),
        execute("without-user", "submit", NO_USER, action=CANCEL_ORDER, subject_id="SO-1002"),
        execute("unknown-param", "submit", action=CANCEL_ORDER, subject_id="SO-1002", params={"refund": True}),
        execute("parcels-missing", "submit", action=CANCEL_PARCELS, subject_id="SO-1005"),
        execute("parcel-shipped", "submit", action=CANCEL_PARCELS, subject_id="SO-1005", params={"parcels": ["PK-5004"]}),
        execute("status-without-execution-id", "status"),
        execute("status-of-unknown-execution", "status", execution_id="no-such-execution"),
        execute("status-without-user", "status", NO_USER, execution_id="no-such-execution"),
        execute("cancel-without-execution-id", "cancel"),
        execute("cancel-unknown-execution", "cancel", execution_id="no-such-execution"),
        interface("confirm-unknown-execution", "confirm", "no-such-execution"),
    ],
}


def context_of(user_id: str) -> dict[str, Any]:
    context: dict[str, Any] = {"session_id": SESSION_ID, "system:run_id": RUN_ID}
    if user_id:
        context["user:id"] = user_id
    return context


class ExecutionIds:
    """The random execution ids of one scenario, by the name of the step that returned each."""

    def __init__(self) -> None:
        self._by_step: dict[str, str] = {}

    def remember(self, step_name: str, content: Any) -> None:
        execution_id = content.get("execution_id") if isinstance(content, dict) else None
        if execution_id and execution_id not in self._by_step.values():
            self._by_step[step_name] = execution_id

    def real(self, given: Any) -> Any:
        matched = EXECUTION_REFERENCE.match(given) if isinstance(given, str) else None
        return self._by_step[matched.group(1)] if matched else given

    def masked(self, value: Any) -> Any:
        if isinstance(value, dict):
            return {
                key: "<time>" if key in MASKED_TIME_KEYS and item else self.masked(item)
                for key, item in value.items()
            }
        if isinstance(value, list):
            return [self.masked(item) for item in value]
        if isinstance(value, str):
            for step_name, execution_id in self._by_step.items():
                value = value.replace(execution_id, f"<execution:{step_name}>")
        return value


async def run_scenario(steps: list[dict[str, Any]]) -> list[dict[str, Any]]:
    runtime = load_ontology_runtime(ONTOLOGY_ROOT)
    with tempfile.TemporaryDirectory() as executions_dir:
        store = build_ontology_execution_store(executions_dir=executions_dir, agent_id="order_desk")
        runner = OntologyExecuteRunner(runtime, store)
        tools = {tool.name: tool for tool in create_ontology_agent_tools(runtime, DOMAINS, runner)}
        execution_ids = ExecutionIds()
        recorded: list[dict[str, Any]] = []
        for step in steps:
            if "interface" in step:
                call = getattr(runner, step["interface"])
                result = await call(execution_ids.real(step["execution_id"]), step["user_id"])
                outcome: dict[str, Any] = {"content": result.to_dict()}
            else:
                arguments = {key: execution_ids.real(item) for key, item in step["arguments"].items()}
                result = await tools[step["tool"]].execute(
                    ToolCall.create(step["tool"], arguments), context_of(step["user_id"]),
                )
                outcome = {
                    "content": result.content,
                    "for_model": result.llm_digest,
                    "events": [
                        {"custom_type": event.custom_type, "payload": event.payload}
                        for event in result.events
                    ],
                }
            execution_ids.remember(step["name"], outcome["content"])
            recorded.append({**step, **execution_ids.masked(outcome)})
        return recorded


def tool_definitions() -> list[dict[str, Any]]:
    runtime = load_ontology_runtime(ONTOLOGY_ROOT)
    tools = create_ontology_agent_tools(runtime, DOMAINS, OntologyExecuteRunner(runtime, None))
    return [
        {"name": tool.name, "description": tool.description, "parameters": tool.get_json_schema()}
        for tool in tools
    ]


def write_json(path: Path, value: Any) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main(out_dir: Path) -> None:
    graph = load_ontology_runtime(ONTOLOGY_ROOT).graph
    (out_dir / "domain-catalog.txt").write_text(
        render_ontology_domain_catalog(graph, DOMAINS) + "\n", encoding="utf-8",
    )
    (out_dir / "agent-guide.txt").write_text(
        render_ontology_agent_guide(graph, DOMAINS) + "\n", encoding="utf-8",
    )
    write_json(out_dir / "tool-definitions.json", tool_definitions())
    for scenario_name, steps in SCENARIOS.items():
        write_json(out_dir / f"{scenario_name}.json", asyncio.run(run_scenario(steps)))


if __name__ == "__main__":
    main(Path(sys.argv[1]))
