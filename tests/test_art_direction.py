import os
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from fastapi.testclient import TestClient

import server
from art_direction import generation_prompt, edit_prompt


class ArtDirectionTests(unittest.TestCase):
    def test_photo_and_illustration_rules_do_not_mix(self):
        photo = generation_prompt("A clay lamp.", "classic", "4:5", True)
        illustration = generation_prompt("A clay lamp.", "illustrated", "9:16")
        self.assertIn("believable anatomy", photo)
        self.assertNotIn("50mm", photo)
        self.assertIn("identifiable person's likeness", photo)
        self.assertIn("editorial illustration", illustration)
        self.assertIn("upper and lower margins", illustration)
        self.assertNotIn("documentary film still", illustration)
        self.assertIn("preserve", edit_prompt("change the cloak color", None,"4:5").lower())

    def test_film_and_editorial_are_distinct_but_both_respect_era(self):
        from art_direction import direct_generation_prompt
        historical = 'People in ancient Jerusalem'
        current = 'People in a modern church'
        for scene in (historical, current):
            film = direct_generation_prompt(scene, 'classic', '16:9')
            editorial = direct_generation_prompt(scene, 'modern', '16:9')
            self.assertIn(scene, film)
            self.assertIn(scene, editorial)
            self.assertIn('Cinematic, photorealistic documentary film still', film)
            self.assertIn('Modern editorial photographic art direction', editorial)
            self.assertIn('historical or present-day setting', film)
            self.assertIn('historical or present-day setting', editorial)
            self.assertNotEqual(film, editorial)
        self.assertIn('Do not mix photographic', generation_prompt(historical, 'illustrated', '16:9'))

    def test_edit_preserves_style_and_canvas_settings(self):
        payload=b'\x89PNG\r\n\x1a\nlocal-qa'
        response=SimpleNamespace(prompt_feedback=None,candidates=[SimpleNamespace(finish_reason=None,content=SimpleNamespace(parts=[SimpleNamespace(inline_data=SimpleNamespace(data=payload,mime_type='image/png'))]))])
        call=AsyncMock(return_value=response)
        provider=SimpleNamespace(aio=SimpleNamespace(models=SimpleNamespace(generate_content=call)))
        with patch.object(server,'client',provider), patch.object(server,'TEAM_ACCESS_TOKEN','qa-local'), patch.object(server,'load_edit_image_input',return_value=('image/png',payload)), patch.object(server,'schedule_background'), patch.object(server,'reserve_credit_usage',return_value=None):
            r=TestClient(server.app).post('/api/edit-image',headers={'X-Team-Token':'qa-local'},json={'imageBase64':'local-qa','editInstruction':'change the cloak color','styleMode':'illustrated','aspectRatio':'9:16','imageSize':'2K'})
        self.assertEqual(r.status_code,200)
        args=call.call_args.kwargs
        self.assertEqual(args['config'].image_config.aspect_ratio,'9:16')
        self.assertEqual(args['config'].image_config.image_size,'2K')
        self.assertIn('editorial illustration',args['contents'].parts[1].text)
        self.assertNotIn('documentary film still',args['contents'].parts[1].text)

if __name__=='__main__': unittest.main()
