from open_webui.routers.studio import format_tool_receipt, native_tool_intent, native_tools_for_chat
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
    assert native_tools_for_chat({**payload, 'user_message': {'role': 'user', 'content': 'Retry the failed presentation job.'}}, 'gpt-oss-20b')


def test_studio_create_preserves_user_brief_without_premature_download_links(monkeypatch):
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
    assert payload['job_id'] == 'job-123'
    assert 'pptx_url' not in payload and 'pdf_url' not in payload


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


def test_studio_status_exposes_pinned_links_only_for_completed_files(monkeypatch):
    async def fake_forward(method, route, user_id):
        return {'status': 'partial', 'stage': 'final-acceptance', 'version': 2,
                'versions': [{'version': 1, 'status': 'partial', 'files': {'pptx': 'ready'}},
                             {'version': 2, 'status': 'partial', 'files': {'pptx': 'ready'}}]}

    monkeypatch.setattr(builtin, '_studio_forward', fake_forward)
    request = Request({'type': 'http', 'scheme': 'https', 'server': ('spockify.eu', 443),
                       'path': '/api/chat/completions', 'root_path': '', 'headers': []})
    result = json.loads(asyncio.run(builtin.get_presentation('job-123', __request__=request, __user__={'id': 'owner'})))
    assert result['downloadable_version'] == 2
    assert result['pptx_url'] == 'https://spockify.eu/api/v1/studio/jobs/job-123/files/pptx?version=2'
    assert result['pdf_url'] == 'https://spockify.eu/api/v1/studio/jobs/job-123/files/pdf?version=2'


def test_studio_receipt_keeps_running_and_partial_versions_distinct():
    job = '97015f01-3fbc-47a5-b05b-863e181d1a5c'
    running = format_tool_receipt('revise_presentation', json.dumps({'job_id': job, 'status': 'running', 'version': 3}))
    assert 'running' in running and 'version 3' in running
    assert 'pptx' not in running and 'accepted' not in running
    partial = format_tool_receipt('get_presentation', json.dumps({
        'job_id': job, 'status': 'partial', 'version': 3, 'accepted': False, 'downloadable_version': 3,
        'pptx_url': f'https://spockify.eu/api/v1/studio/jobs/{job}/files/pptx?version=3',
        'pdf_url': f'https://spockify.eu/api/v1/studio/jobs/{job}/files/pdf?version=3',
    }))
    assert 'partial' in partial and 'not passed the full quality gate' in partial
    assert 'version 3' in partial and 'Editable PowerPoint' in partial and 'PDF' in partial
    assert format_tool_receipt('search_web', '{}') is None
