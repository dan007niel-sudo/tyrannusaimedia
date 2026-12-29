import base64
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from fastapi.testclient import TestClient
import server
from art_direction import direct_generation_prompt, targeted_edit_prompt

def image_uri(b=b"fixture"):
    return "data:image/png;base64,"+base64.b64encode(b).decode()

class ConversationalWorkflowTests(unittest.TestCase):
    def setUp(self):
        image=SimpleNamespace(inline_data=SimpleNamespace(mime_type='image/png',data=b'output'))
        self.provider=AsyncMock(return_value=SimpleNamespace(prompt_feedback=None,
            candidates=[SimpleNamespace(finish_reason=None,content=SimpleNamespace(parts=[image]))]))
        self.patches=[patch.object(server,'client',SimpleNamespace(aio=SimpleNamespace(models=SimpleNamespace(generate_content=self.provider)))),
                      patch.object(server,'TEAM_ACCESS_TOKEN','local-only'),patch.object(server,'schedule_background'),
                      patch.object(server,'reserve_credit_usage',return_value=None),
                      patch.object(server,'supabase_client',None)]
        for p in self.patches:p.start()
        self.addCleanup(lambda:[p.stop() for p in reversed(self.patches)])
        self.http=TestClient(server.app)
        self.headers={'X-Team-Token':'local-only'}

    def test_direct_single_request_with_logo_reference(self):
        r=self.http.post('/api/generate-images',headers=self.headers,json={
          'metaphorPrompt':'People holding the requested flag','directMode':True,'referencePurpose':'logo',
          'imageSize':'1K','requests':[{'key':'banner','ratio':'16:9'}],'referenceImage':image_uri()})
        self.assertEqual(r.status_code,200)
        self.assertEqual(self.provider.call_count,1)
        args=self.provider.call_args.kwargs
        self.assertEqual(len(args['contents'].parts),2)
        self.assertIn('authoritative logo shape',args['contents'].parts[-1].text)
        self.assertIn('without replacing',args['contents'].parts[-1].text)
        self.assertEqual(args['config'].image_config.aspect_ratio,'16:9')

    def test_direct_rejects_multiple_formats_without_provider_call(self):
        r=self.http.post('/api/generate-images',headers=self.headers,json={'metaphorPrompt':'test','directMode':True,
          'requests':[{'key':'banner','ratio':'16:9'},{'key':'feed','ratio':'4:5'}]})
        self.assertEqual(r.status_code,400);self.provider.assert_not_called()

    def test_gallery_recipe_passes_own_content_and_poster_mode(self):
        r=self.http.post('/api/generate-images',headers=self.headers,json={
          'metaphorPrompt':'Theme: Mut im Alltag\nBible passage: Johannes 3,16','directMode':True,'galleryStyleId':'09',
          'imageSize':'2K','requests':[{'key':'feed','ratio':'4:5'}]})
        self.assertEqual(r.status_code,200);self.assertEqual(self.provider.call_count,1)
        args=self.provider.call_args.kwargs
        prompt=args['contents'].parts[-1].text
        self.assertIn('Mut im Alltag',prompt);self.assertIn('Johannes 3,16',prompt)
        self.assertNotIn('Neu werden',prompt);self.assertNotIn('2. Korinther 5,17',prompt)
        self.assertIn('finished edge-to-edge Christian poster',prompt)
        self.assertIn('Conceptual art with physical sculpture',prompt)
        self.assertEqual(args['config'].image_config.image_size,'2K')

    def test_unknown_gallery_style_rejects_before_model(self):
        for style,direct in [('99',True),('09',False)]:
            r=self.http.post('/api/generate-images',headers=self.headers,json={
              'metaphorPrompt':'new theme','directMode':direct,'galleryStyleId':style,
              'requests':[{'key':'feed','ratio':'4:5'}]})
            self.assertEqual(r.status_code,400);self.provider.assert_not_called()

    def test_editable_gallery_recipe_creates_only_artwork(self):
        r=self.http.post('/api/generate-images',headers=self.headers,json={
          'metaphorPrompt':'Theme: Eigenes Thema\nBible passage: Johannes 3,16','directMode':True,'galleryStyleId':'21','galleryOutput':'editable',
          'imageSize':'2K','requests':[{'key':'feed','ratio':'4:5'}]})
        self.assertEqual(r.status_code,200);self.assertEqual(self.provider.call_count,1)
        prompt=self.provider.call_args.kwargs['contents'].parts[-1].text
        self.assertIn('ONLY the background artwork',prompt)
        self.assertIn('Never draw words',prompt)
        self.assertIn('top area aligned left',prompt)
        self.assertIn('Eigenes Thema',prompt)
        self.assertNotIn('In deiner Hand',prompt);self.assertNotIn('Jesaja 64,7',prompt)

    def test_gallery_output_without_id_rejected(self):
        r=self.http.post('/api/generate-images',headers=self.headers,json={'metaphorPrompt':'test','directMode':True,
          'galleryOutput':'editable','requests':[{'key':'feed','ratio':'4:5'}]})
        self.assertEqual(r.status_code,400);self.provider.assert_not_called()

    def test_complete_flyer_edit_reference_is_second_image(self):
        r=self.http.post('/api/edit-image',headers=self.headers,json={'imageBase64':image_uri(b'original'),
           'editInstruction':'Add flags to hands','editMode':'flyer','referencePurpose':'logo',
           'referenceImage':image_uri(b'logo'),'aspectRatio':'16:9','imageSize':'1K'})
        self.assertEqual(r.status_code,200);self.assertEqual(self.provider.call_count,1)
        parts=self.provider.call_args.kwargs['contents'].parts
        self.assertEqual(len(parts),3);self.assertEqual(parts[0].inline_data.data,b'original')
        self.assertEqual(parts[1].inline_data.data,b'logo')
        self.assertIn('Preserve existing typography',parts[2].text)
        self.assertIn('ONLY the supplied logo',parts[2].text)
        self.assertIn('requested changes take precedence',parts[2].text)
        self.assertEqual(self.provider.call_args.kwargs['config'].image_config.aspect_ratio,'16:9')

    def test_invalid_reference_blocks_before_provider(self):
        r=self.http.post('/api/edit-image',headers=self.headers,json={'imageBase64':image_uri(),
          'editInstruction':'Add flags','editMode':'flyer','referenceImage':'not a data URI','aspectRatio':'16:9'})
        self.assertEqual(r.status_code,400);self.provider.assert_not_called()

    def test_raw_image_preserves_medium_without_forcing_style(self):
        p=targeted_edit_prompt('Brighten lantern','artwork','4:5')
        self.assertIn('medium',p)
        self.assertNotIn('documentary film still',p)
        self.assertNotIn('Keep the existing artwork free of added typography and logos',p)

if __name__=='__main__': unittest.main()
