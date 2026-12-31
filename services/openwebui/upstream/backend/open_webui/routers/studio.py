"""Authenticated OpenWebUI proxy for the optional Studio presentation worker."""

import os
import re

import aiohttp
from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field

from open_webui.utils.auth import get_verified_user
from open_webui.utils.session_pool import get_session

router = APIRouter()


def configured() -> bool:
    return bool(os.environ.get('SPOCKIFY_STUDIO_URL') and os.environ.get('SPOCKIFY_STUDIO_SERVICE_TOKEN'))


def native_tool_intent(messages: list[dict], model_id: str) -> bool:
    """Use native tools for ordinary Studio requests on known tool-capable routes."""
    if not re.match(r'^(?:gpt-oss(?:[-:]|$)|spockify-auto$)', model_id, re.I):
        return False
    last_user = next((message for message in reversed(messages) if message.get('role') == 'user'), None)
    if not last_user:
        return False
    content = last_user.get('content', '')
    if isinstance(content, list):
        content = ' '.join(part.get('text', '') for part in content if isinstance(part, dict))
    if not isinstance(content, str):
        return False
    return bool(
        re.search(r'\b(?:presentations?|presentationen|presentationer|presentationerna|powerpoint|pptx|slides?|deck|bildspel(?:et)?|bild(?:er|erna|en)?)\b', content, re.I)
        and re.search(r'\b(?:create|make|build|generate|prepare|produce|design|revise|edit|update|change|add|remove|download|retrieve|get|show|skapa|gör|bygg|generera|ändra|uppdatera|visa|ladda ner|lägg till)\b', content, re.I)
    )


def native_tools_for_chat(form_data: dict, model_id: str) -> bool:
    """Handle both new-chat user_message and follow-up messages payloads."""
    if not configured() or (form_data.get('params') or {}).get('function_calling') not in (None, 'default'):
        return False
    messages = form_data.get('messages') or [form_data.get('user_message') or form_data.get('parent_message') or {}]
    return native_tool_intent(messages, model_id)


async def forward(method: str, route: str, user_id: str, payload: dict | None = None):
    if not configured():
        raise HTTPException(status_code=503, detail='Studio presentation worker is not configured')
    url = os.environ['SPOCKIFY_STUDIO_URL'].rstrip('/') + route
    headers = {
        'X-Studio-Token': os.environ['SPOCKIFY_STUDIO_SERVICE_TOKEN'],
        'X-Studio-User-Id': user_id,
    }
    session = await get_session()
    try:
        async with session.request(method, url, headers=headers, json=payload) as upstream:
            if upstream.status >= 400:
                raise HTTPException(status_code=upstream.status, detail=(await upstream.text())[:500])
            return await upstream.json()
    except aiohttp.ClientError as error:
        raise HTTPException(status_code=502, detail='Studio presentation worker is unreachable') from error


class CreateBody(BaseModel):
    brief: str
    sources: list[dict] = Field(default_factory=list)
    coverImage: dict | None = None


class ReviseBody(BaseModel):
    request: str
    sources: list[dict] = Field(default_factory=list)
    coverImage: dict | None = None


@router.post('/jobs')
async def create_job(body: CreateBody, user=Depends(get_verified_user)):
    return await forward('POST', '/jobs', user.id, {'brief': body.brief, 'sources': body.sources, 'coverImage': body.coverImage})


@router.post('/jobs/{job_id}/revise')
async def revise_job(job_id: str, body: ReviseBody, user=Depends(get_verified_user)):
    return await forward('POST', f'/jobs/{job_id}/revise', user.id, {'request': body.request, 'sources': body.sources, 'coverImage': body.coverImage})


@router.get('/jobs/{job_id}')
async def get_job(job_id: str, user=Depends(get_verified_user)):
    return await forward('GET', f'/jobs/{job_id}', user.id)


@router.get('/jobs/{job_id}/files/{kind}')
async def get_file(job_id: str, kind: str, version: int | None = None, user=Depends(get_verified_user)):
    if kind not in ('pptx', 'pdf'):
        raise HTTPException(status_code=404, detail='File unavailable')
    if not configured():
        raise HTTPException(status_code=503, detail='Studio presentation worker is not configured')
    url = os.environ['SPOCKIFY_STUDIO_URL'].rstrip('/') + f'/jobs/{job_id}/files/{kind}'
    if version is not None:
        if version < 1:
            raise HTTPException(status_code=400, detail='Invalid Studio version')
        url += f'?version={version}'
    session = await get_session()
    try:
        async with session.get(url, headers={
            'X-Studio-Token': os.environ['SPOCKIFY_STUDIO_SERVICE_TOKEN'],
            'X-Studio-User-Id': user.id,
        }) as upstream:
            if upstream.status >= 400:
                raise HTTPException(status_code=upstream.status, detail='File unavailable')
            content = await upstream.read()
            if len(content) > 50_000_000:
                raise HTTPException(status_code=413, detail='Studio file exceeds delivery limit')
            return Response(content, media_type=upstream.headers.get('content-type'), headers={
                'Content-Disposition': upstream.headers.get('content-disposition', f'attachment; filename="studio.{kind}"'),
                'Cache-Control': 'private, no-store',
            })
    except aiohttp.ClientError as error:
        raise HTTPException(status_code=502, detail='Studio presentation worker is unreachable') from error
