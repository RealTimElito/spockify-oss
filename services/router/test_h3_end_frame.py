"""H3 FL2VA HTTP → persisted job → Comfy graph contract, without GPU work."""

import base64
import copy
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

import cartoon_pipeline
import main
import video_gen
from image_models import MINIMAX_H3_ID, WAN21_FLF_ID, video_limits_for
from test_video_gen import _PNG_B64, _isolate_video_store


PNG = base64.b64decode(_PNG_B64)
DATA_URL = f"data:image/png;base64,{_PNG_B64}"
CATALOG = [{"id": MINIMAX_H3_ID, "runnable": True, "api_ready": True}]


class H3HttpTests(unittest.TestCase):
    def setUp(self):
        _isolate_video_store(self)
        for patch in (
            mock.patch.object(main, "_check_auth_api_key", new_callable=mock.AsyncMock),
            mock.patch.object(video_gen, "_catalog", mock.AsyncMock(return_value=CATALOG)),
            mock.patch.object(video_gen, "scan_open_jealousy", return_value={"flf_installed": False}),
            mock.patch.object(video_gen, "video_generation_disabled", return_value=False),
        ):
            patch.start()
            self.addCleanup(patch.stop)
        patch = mock.patch.object(video_gen, "_generate_job", new_callable=mock.AsyncMock)
        self.generate = patch.start()
        self.addCleanup(patch.stop)
        self.client = TestClient(main.app)
        self.addCleanup(self.client.close)

    def test_both_aliases_in_json_and_multipart_without_wan_weights(self):
        for alias in ("end_image", "last_frame"):
            for multipart in (False, True):
                with self.subTest(alias=alias, multipart=multipart):
                    payload = {"prompt": "walk to the door", "model": "minimax-h3", "size": "1344x768"}
                    if multipart:
                        response = self.client.post("/v1/videos", data=payload, files={
                            "input_reference": ("first.png", PNG, "image/png"),
                            alias: ("end.png", PNG, "image/png"),
                        })
                    else:
                        response = self.client.post("/v1/videos", json={
                            **payload, "input_reference": DATA_URL, alias: DATA_URL,
                        })
                    self.assertEqual(response.status_code, 200, response.text)
                    job = response.json()
                    self.assertEqual(job["model"], MINIMAX_H3_ID)
                    self.assertTrue(job["last_frame_requested"])
                    self.assertFalse(job["last_frame_applied"])
                    self.assertEqual(job["frame_conditioning"], "first_last")
                    self.assertEqual(job["frame_resize"], {
                        "canvas": "1344x768", "first_frame": "stretch", "last_frame": "center_crop",
                    })
                    self.assertEqual(self.generate.call_args.kwargs["end_image"], (PNG, "image/png"))
                    status = self.client.get(f"/v1/videos/{job['id']}")
                    self.assertEqual(status.status_code, 200, status.text)
                    self.assertEqual(status.json()["last_frame_requested"], True)
                    stored = video_gen._load_job_from_disk(job["id"])["meta"]
                    self.assertEqual(stored["frame_conditioning"], "first_last")

    def test_single_still_stays_i2v(self):
        response = self.client.post("/v1/videos", json={
            "prompt": "walk", "model": "minimax-h3", "input_reference": DATA_URL,
        })
        self.assertEqual(response.status_code, 200, response.text)
        self.assertFalse(response.json()["last_frame_requested"])
        self.assertFalse(response.json()["last_frame_applied"])
        self.assertEqual(response.json()["frame_conditioning"], "first")
        self.assertIsNone(self.generate.call_args.kwargs["end_image"])

    def test_bad_mixes_are_400_before_enqueue_in_both_encodings(self):
        bad_fields = [
            {"end_image": DATA_URL, "last_frame": DATA_URL},
            {"end_image": DATA_URL, "extend_from": "video_previous"},
            {"input_references": "[]"}, {"ref2va": "true"}, {"ref2va": "false"},
            {"ref_images": "[]"}, {"ref_image_1": DATA_URL}, {"mode": "ref2va"},
            {"last_frame": ""}, {"end_image": "not an image"},
        ]
        for extra in bad_fields:
            for multipart in (False, True):
                with self.subTest(fields=list(extra), multipart=multipart):
                    payload = {"prompt": "walk", "model": "minimax-h3", **extra}
                    response = self.client.post("/v1/videos", **(
                        {"data": payload, "files": {"input_reference": ("first.png", PNG, "image/png")}}
                        if multipart else {"json": {**payload, "input_reference": DATA_URL}}
                    ))
                    self.assertEqual(response.status_code, 400, response.text)
        self.generate.assert_not_called()

    def test_empty_end_upload_is_not_silently_dropped(self):
        response = self.client.post("/v1/videos", data={"prompt": "walk", "model": "minimax-h3"},
                                    files={"last_frame": ("empty.png", b"", "image/png")})
        self.assertEqual(response.status_code, 400, response.text)
        self.generate.assert_not_called()

    def test_cartoon_accepts_end_aliases_and_rejects_bad_mixes(self):
        with mock.patch.object(cartoon_pipeline, "run_cartoon", mock.AsyncMock(return_value={"videos": []})) as run:
            for alias in ("end_image", "last_frame"):
                for multipart in (False, True):
                    payload = {"prompt": "walk", "video_model": "minimax-h3"}
                    response = self.client.post("/v1/cartoon", **(
                        {"data": payload, "files": {alias: ("end.png", PNG, "image/png")}}
                        if multipart else {"json": {**payload, alias: DATA_URL}}
                    ))
                    self.assertEqual(response.status_code, 200, response.text)
                    self.assertEqual(run.call_args.kwargs["end_image"], PNG if multipart else DATA_URL)
            run.reset_mock()
            for extra in ({"ref2va": True}, {"end_image": DATA_URL, "extend_from": "video_old"}):
                response = self.client.post("/v1/cartoon", json={"prompt": "walk", "video_model": "minimax-h3", **extra})
                self.assertEqual(response.status_code, 400, response.text)
            run.assert_not_called()

    def test_openapi_and_cold_catalog_advertise_end_frame(self):
        spec = self.client.get("/openapi.json").json()
        for path in ("/v1/videos", "/v1/cartoon"):
            content = spec["paths"][path]["post"]["requestBody"]["content"]
            for alias in ("end_image", "last_frame"):
                self.assertIn(alias, content["application/json"]["schema"]["properties"])
                field = content["multipart/form-data"]["schema"]["properties"][alias]
                self.assertEqual(field["format"], "binary")
                self.assertIn("extend_from", field["description"])
        self.assertTrue(video_limits_for("minimax-h3")["end_image_supported"])


class H3RenderTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        _isolate_video_store(self)

    async def render(self, *, end=True, first=True, queue_error=False, drop_link=False, model=MINIMAX_H3_ID):
        video_id = "video_h3_test"
        record = {"meta": {"id": video_id, "status": "in_progress", "last_frame_applied": False}, "mp4": None}
        video_gen._remember(video_id, record)
        graphs = []

        async def upload(_client, raw, mime, filename, **_kwargs):
            self.assertEqual((raw, mime), (PNG, "image/png"))
            return filename + ".png"

        async def queue(_client, graph, _client_id, **_kwargs):
            self.assertFalse(record["meta"]["last_frame_applied"])
            graphs.append(copy.deepcopy(graph))
            if queue_error:
                raise video_gen.VideoGenError("queue rejected", 502)
            return "prompt_h3"

        async def history(*_args, **_kwargs):
            self.assertEqual(record["meta"]["last_frame_applied"], end)
            return {}

        apply = video_gen.apply_workflow

        def mutate(graph, **kwargs):
            apply(graph, **kwargs)
            if drop_link:
                graph["5"]["inputs"].pop("last_frame", None)

        with (
            mock.patch.object(video_gen, "_upload_input_image", side_effect=upload),
            mock.patch.object(video_gen, "_queue_prompt", side_effect=queue),
            mock.patch.object(video_gen, "_wait_history", side_effect=history),
            mock.patch.object(video_gen, "_media_files", return_value=[{"filename": "out.mp4"}]),
            mock.patch.object(video_gen, "_download_image", mock.AsyncMock(return_value=b"mp4")),
            mock.patch.object(video_gen, "apply_workflow", side_effect=mutate),
        ):
            await video_gen._render(prompt="walk", model_name=model, width=1344, height=768,
                                    length=73, image=(PNG, "image/png") if first else None,
                                    end_image=(PNG, "image/png") if end else None,
                                    video_id=video_id, fps=24, with_audio=False)
        stored = video_gen._load_job_from_disk(video_id)["meta"]
        self.assertEqual(stored["last_frame_applied"], end)
        return graphs[0]

    async def test_uploaded_frames_reach_same_free_h3_graph(self):
        graph = await self.render()
        self.assertEqual(graph["1"]["inputs"]["unet_name"], MINIMAX_H3_ID)
        self.assertEqual(graph["5"]["class_type"], "MiniMaxH3ImageToVideo")
        self.assertEqual(graph["5"]["inputs"]["first_frame"], ["15", 0])
        self.assertEqual(graph["5"]["inputs"]["last_frame"], ["16", 0])
        self.assertEqual(graph["16"]["class_type"], "LoadImage")
        self.assertEqual(graph["16"]["inputs"]["image"], "video_h3_test-end.png")
        self.assertNotIn("_spockify_end_image", graph)

    async def test_single_still_and_last_only_have_no_phantom_inputs(self):
        graph = await self.render(end=False)
        self.assertNotIn("last_frame", graph["5"]["inputs"])
        self.assertNotIn("16", graph)
        graph = await self.render(first=False)
        self.assertNotIn("first_frame", graph["5"]["inputs"])
        self.assertEqual(graph["5"]["inputs"]["last_frame"], ["16", 0])

    async def test_failed_or_dropped_end_frame_never_reports_applied(self):
        for kwargs in ({"queue_error": True}, {"drop_link": True}):
            with self.subTest(kwargs=kwargs), self.assertRaises(video_gen.VideoGenError):
                await self.render(**kwargs)
            self.assertFalse(video_gen.get_video("video_h3_test")["last_frame_applied"])

    async def test_wan_flf_still_wires_end_and_reports_applied(self):
        graph = await self.render(model=WAN21_FLF_ID)
        self.assertEqual(graph["83"]["inputs"]["end_image"], ["72", 0])

    async def test_extend_and_end_rejected_for_internal_callers(self):
        with self.assertRaises(video_gen.VideoGenError) as ctx:
            await video_gen.enqueue_video(prompt="walk", model="minimax-h3", end_image=DATA_URL, extend_from="video_old")
        self.assertEqual(ctx.exception.status_code, 400)


class H3CartoonTests(unittest.IsolatedAsyncioTestCase):
    async def test_full_cartoon_uses_h3_timing_and_selected_end(self):
        tiles = [{"index": i, "row": i // 2, "col": i % 2, "width": 64, "height": 64,
                  "mime": "image/png", "b64_json": _PNG_B64} for i in range(4)]
        job = {"id": "video_h3", "model": MINIMAX_H3_ID, "fps": 24,
               "last_frame_requested": True, "last_frame_applied": False}
        with (
            tempfile.TemporaryDirectory() as root,
            mock.patch.object(cartoon_pipeline, "CARTOON_ROOT", Path(root)),
            mock.patch.object(cartoon_pipeline, "slice_grid", return_value=tiles),
            mock.patch.object(cartoon_pipeline, "scan_open_jealousy", return_value={"flf_installed": False}),
            mock.patch.object(cartoon_pipeline, "video_edit_status", return_value={"ready": False}),
            mock.patch.object(video_gen, "enqueue_video", mock.AsyncMock(return_value=job)) as enqueue,
        ):
            for end in (None, PNG):
                result = await cartoon_pipeline.run_cartoon(
                    prompt="walk", video_model="minimax-h3", grid_image=PNG, seconds=3, end_image=end,
                )
                self.assertEqual(enqueue.call_args.kwargs["end_image"], PNG if end else DATA_URL)
                self.assertEqual(result["frame_contract"]["model"], MINIMAX_H3_ID)
                self.assertEqual(result["frame_contract"]["rule"], "17k+5")
                self.assertEqual(result["frame_contract"]["frames"], 73)
                self.assertEqual(result["videos"][0]["end_frame_source"], "upload" if end else "tile")

    async def test_h3_pairs_do_not_require_wan_and_echo_frame_metadata(self):
        tile = {"index": 0, "mime": "image/png", "b64_json": _PNG_B64}
        job = {"id": "video_h3", "model": MINIMAX_H3_ID, "last_frame_requested": True,
               "last_frame_applied": False, "frame_conditioning": "first_last"}
        with (
            mock.patch.object(cartoon_pipeline, "scan_open_jealousy", return_value={"flf_installed": False}),
            mock.patch.object(video_gen, "enqueue_video", mock.AsyncMock(return_value=job)) as enqueue,
        ):
            out = await cartoon_pipeline.enqueue_flf_pairs(pairs=[(tile, {**tile, "index": 3})],
                                                          motion_prompt="walk", video_model="minimax-h3", end_image=PNG)
        self.assertEqual(enqueue.call_args.kwargs["end_image"], PNG)
        self.assertEqual(out[0]["end_frame_source"], "upload")
        self.assertIsNone(out[0]["end_index"])
        self.assertTrue(out[0]["last_frame_requested"])
        self.assertFalse(out[0]["last_frame_applied"])

    async def test_adjacent_override_rejected_before_grid_generation(self):
        with mock.patch.object(cartoon_pipeline, "generate_sprite_grid", new_callable=mock.AsyncMock) as grid:
            with self.assertRaises(cartoon_pipeline.CartoonError) as ctx:
                await cartoon_pipeline.run_cartoon(prompt="walk", video_model="minimax-h3", pair_mode="adjacent", end_image=PNG)
        self.assertEqual(ctx.exception.status_code, 400)
        grid.assert_not_called()


if __name__ == "__main__":
    unittest.main()
