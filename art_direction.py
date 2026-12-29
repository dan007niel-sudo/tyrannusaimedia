"""Image rules of the Tyrannus editor, independent from any model or API."""
STYLE = {
    "classic": (
        "Cinematic, photorealistic documentary film still. Use immersive framing, a single motivated light direction, "
        "natural shadow falloff and real material textures. If people are present, keep "
        "believable anatomy, hands and skin texture; avoid plastic retouching or exaggerated pores. "
        "Honor the requested historical or present-day setting; use period-appropriate wardrobe and objects for historical scenes."
    ),
    "modern": (
        "Modern editorial photographic art direction, restrained and tactile. Use clean, intentional framing with negative space, "
        "believable materials and light, with calm tonal contrast. If people are present, retain "
        "natural proportions, skin, hands and expressions; no stock-photo gloss. The modern look describes photographic treatment, not the era: honor the requested historical or present-day setting."
    ),
    "illustrated": (
        "Intentional editorial illustration. Choose one coherent visual medium: drawn, printmaking "
        "or painterly as requested. Use deliberate silhouettes, coherent mark-making, a restrained "
        "palette and readable shapes. Do not mix photographic skin, lens effects, fake 3D or photorealism."
    ),
}
FORMAT = {
    "4:5": "Vertical feed: keep the key motif fully within the inner image and leave calm title space.",
    "9:16": "Story: protect the upper and lower margins and leave calm space for title; avoid edge crops.",
    "16:9": "Wide banner: design across the full width; keep the key motif clear of the title area.",
}
CORE = (
    "This is the background artwork for a Tyrannus event flyer. Honor the Bible passage, event concept "
    "and requested medium. One clear visual idea with a quiet area for the title; no generated text, "
    "lettering, logos, watermarks or event details. These are added by the editor."
)
def generation_prompt(brief: str, style: str, ratio: str, has_reference: bool = False) -> str:
    ref = ("Use the attached style reference only for its intended visual cues; do not copy any "
           "lettering, logos, or identifiable person's likeness." if has_reference else "")
    return "\n\n".join(filter(None,(brief, CORE, STYLE.get(style,STYLE["classic"]), FORMAT.get(ratio,"Protect important details from the edges."),ref)))
def edit_prompt(instruction: str, style: str | None, ratio: str) -> str:
    return "\n\n".join(filter(None,(
        f"Make only this requested change: {instruction}",
        "Preserve the original subjects, naturally recognizable identity, defining composition, visual medium, and approved details outside the requested change. Keep the existing artwork free of added typography and logos.",
        STYLE.get(style) if style else "Maintain the reference image's existing medium; never switch between illustration and photography by default.",
        FORMAT.get(ratio),
    )))


def targeted_edit_prompt(instruction: str, mode: str, ratio: str, reference_purpose: str | None = None) -> str:
    subject = ("This is a complete flyer. Preserve existing typography, wording, layout and brand marks unless the user specifically asks to change them."
               if mode == "flyer" else "This is image artwork. Preserve existing visual details; do not add flyer titles or event text unless explicitly requested.")
    reference = ("Image 2 is ONLY the supplied logo reference. Use its exact visible mark and proportions for the requested logo or flags, not its surrounding background."
                 if reference_purpose == "logo" else
                 "Image 2 is a visual reference only; use it for the user's specified visual changes, not as the source image." if reference_purpose else "")
    return "\n\n".join(filter(None,(
        "Image 1 is the source to edit. "+subject,
        "CHANGE exactly what the user asks: "+instruction,
        "KEEP the existing subject, identities, composition, medium, lighting and unrequested details. The requested changes take precedence over preservation if they conflict. Do not redesign unrelated areas.",
        f"Keep the specified {ratio} canvas; do not crop or reframe unless explicitly requested or required by that format.",
        reference,
    )))


def direct_generation_prompt(brief: str, style: str, ratio: str, reference_purpose: str | None = None) -> str:
    ref = ("Use the attached image as the authoritative logo shape only for explicitly requested in-scene flags or objects; preserve its proportions, do not copy the background."
           if reference_purpose == "logo" else "Use the attached image as the visual reference for the requested image, not its unrelated content." if reference_purpose else "")
    return "\n\n".join(filter(None,(
        brief,
        "Create the requested concrete motif without replacing it with a different metaphor. This is the background artwork, so leave a calm title area and do not invent event titles or text overlays. Explicitly requested logos on physical objects are permitted.",
        STYLE.get(style,STYLE["classic"]),FORMAT.get(ratio,"Protect important details from the edges."),ref,
    )))


# Gallery examples are reusable style recipes, not event content.
import json as _gallery_json
from pathlib import Path as _GalleryPath
GALLERY_ENTRIES = {item["id"]: item for item in _gallery_json.loads(_GalleryPath(__file__).with_name("gallery_catalog.json").read_text(encoding="utf-8"))}
GALLERY_STYLES = {key: item["recipe"] for key,item in GALLERY_ENTRIES.items()}

def gallery_poster_prompt(brief: str, gallery_style_id: str, ratio: str, reference_purpose: str | None = None) -> str:
    style_recipe = GALLERY_STYLES[gallery_style_id]
    return "\n\n".join(filter(None,(
        "Create a finished edge-to-edge Christian poster, not background-only artwork. Render only the event title and Bible passage provided by the user, and event details or additional text only if explicitly supplied. Spell all wording exactly; do not invent a date, names, quotes, addresses or logos. The Theme field is the title, unless the user explicitly specified another title.",
        brief,
        "Visual and typographic direction: "+style_recipe,
        "Apply the direction to the user's own theme, not the sample gallery content. Premium editorial art direction, legible type, purposeful hierarchy and generous safe margins, clear contrast. Do not cut through figures with abrupt horizontal masks; intentionally full-bleed elements extend to the canvas edge. No mockup, margin frame, generated logo or watermark.",
        f"Canvas {ratio}. Keep all important typography within safe margins.",
        "The user's attached visual reference is for explicitly requested cues only; avoid copying unrelated text or imagery." if reference_purpose == "visual" else
        "The user's attached logo is authoritative only for explicitly requested logo details on physical objects; do not invent a new brand mark." if reference_purpose == "logo" else ""
    )))


def gallery_artwork_prompt(brief: str, gallery_style_id: str, ratio: str, reference_purpose: str | None = None) -> str:
    entry=GALLERY_ENTRIES[gallery_style_id]
    typography=entry["typography"]
    return "\n\n".join(filter(None,(
        "Generate ONLY the background artwork, not a finished flyer. Never draw words, letters, text, watermarks or typography, even where style guidance mentions typographic treatment. The browser will place the real editable font separately.",
        brief,
        "Visual direction: "+entry["recipe"]+". Apply visual/material/lighting cues only, not the sample's theme or typography.",
        "Leave calm uncluttered negative space for an independently typeset title in the "+typography["titlePosition"]+" area aligned "+typography["titleAlign"]+". Protect this area and the footer; keep the picture immersive, with carefully chosen composition and natural transitions.",
        f"Canvas {ratio}. Avoid clipping important details and abrupt portrait cut edges.",
        "Use the supplied visual reference for the requested visual cues only, not the original text." if reference_purpose=="visual" else
        "Use the supplied logo only for explicitly requested in-scene objects or flags." if reference_purpose=="logo" else ""
    )))
