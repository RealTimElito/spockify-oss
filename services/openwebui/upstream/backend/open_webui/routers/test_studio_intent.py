from open_webui.routers.studio import native_tool_intent, native_tools_for_chat
import asyncio
import json

from fastapi import Request
from open_webui.tools import builtin


def test_studio_native_tool_intent_for_ordinary_requests():
    assert native_tool_intent(
        [{'role': 'user', 'content': 'Create an editable PowerPoint presentation for city leaders.'}],
        'gpt-oss-20b',
    )
    assert native_tool_intent(
        [{'role': 'user', 'content': [{'type': 'text', 'text': 'Gör ett bildspel på svenska.'}]}],
        'spockify-auto',
    )
    assert native_tool_intent(
        [{'role': 'user', 'content': 'Make slide 3 more concise in the deck.'}],
        'gpt-oss-120b',
    )
    assert native_tool_intent(
        [{'role': 'user', 'content': 'Ändra presentationen och lägg till en bild med tydlig rekommendation.'}],
        'gpt-oss-20b',
    )


def test_studio_native_tool_intent_avoids_unrelated_or_unsupported_requests():
    assert not native_tool_intent([{'role': 'user', 'content': 'Hello, how are you?'}], 'gpt-oss-20b')
    assert not native_tool_intent([{'role': 'user', 'content': 'Explain how PowerPoint stores slides.'}], 'gpt-oss-20b')
    assert not native_tool_intent([{'role': 'user', 'content': 'Create a PowerPoint.'}], 'unsupported-model')
    assert not native_tool_intent([], 'gpt-oss-20b')


def test_studio_native_tools_for_browser_new_chat_payload(monkeypatch):
    monkeypatch.setenv('SPOCKIFY_STUDIO_URL', 'http://127.0.0.1:18704')
    monkeypatch.setenv('SPOCKIFY_STUDIO_SERVICE_TOKEN', 'test-token')
    payload = {'params': {}, 'user_message': {'role': 'user', 'content': 'Create a four-slide PowerPoint presentation.'}}
    assert native_tools_for_chat(payload, 'gpt-oss-20b')
    assert native_tools_for_chat({**payload, 'params': {'function_calling': 'default'}}, 'gpt-oss-20b')
    assert not native_tools_for_chat({**payload, 'params': {'function_calling': 'none'}}, 'gpt-oss-20b')
    assert not native_tools_for_chat({**payload, 'user_message': {'role': 'user', 'content': 'Hello'}}, 'gpt-oss-20b')


def test_studio_create_preserves_user_brief_and_returns_exact_download_origin(monkeypatch):
    forwarded = {}

    async def fake_inputs(metadata, user_id):
        return [], None

    async def fake_forward(method, route, user_id, payload):
        forwarded.update(payload)
        return {'id': 'job-123', 'version': 1}

    monkeypatch.setattr(builtin, '_studio_attached_inputs', fake_inputs)
    monkeypatch.setattr(builtin, '_studio_forward', fake_forward)
    request = Request({'type': 'http', 'scheme': 'https', 'server': ('spockify.eu', 443),
                       'path': '/api/chat/completions', 'root_path': '', 'headers': []})
    original = 'Create a four-slide PowerPoint presentation about a fictional city intake pilot.'
    result = asyncio.run(builtin.create_presentation(
        brief='Invented five-department scope and 25% savings', __request__=request,
        __user__={'id': 'owner'}, __metadata__={'user_message': {'role': 'user', 'content': original}},
    ))
    payload = json.loads(result)
    assert forwarded['brief'] == original
    assert payload['status'] == 'running'
    assert payload['pptx_url'] == 'https://spockify.eu/api/v1/studio/jobs/job-123/files/pptx?version=1'
    assert payload['pdf_url'] == 'https://spockify.eu/api/v1/studio/jobs/job-123/files/pdf?version=1'


def test_studio_revision_preserves_user_instruction(monkeypatch):
    forwarded = {}

    async def fake_inputs(metadata, user_id):
        return [], None

    async def fake_forward(method, route, user_id, payload):
        forwarded.update(payload)
        return {'id': 'job-123', 'version': 2}

    monkeypatch.setattr(builtin, '_studio_attached_inputs', fake_inputs)
    monkeypatch.setattr(builtin, '_studio_forward', fake_forward)
    instruction = 'Make the recommendation on slide four shorter and more decisive.'
    result = asyncio.run(builtin.revise_presentation(
        job_id='job-123', request='Change all metrics to invented targets', __user__={'id': 'owner'},
        __metadata__={'user_message': {'role': 'user', 'content': instruction}},
    ))
    assert forwarded['request'] == instruction
    assert json.loads(result)['version'] == 2
