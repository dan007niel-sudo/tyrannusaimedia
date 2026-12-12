"""Image rules of the Tyrannus editor, independent from any model or API."""
STYLE = {
    "classic": (
        "Photorealistic documentary film still. Use a single motivated light direction, "
        "natural shadow falloff and real material textures. If people are present, keep "
        "believable anatomy, hands and skin texture; avoid plastic retouching or exaggerated pores. "
        "Use period-appropriate wardrobe and objects when the brief calls for a historic scene."
    ),
    "modern": (
        "Contemporary editorial photography, restrained and tactile. Use deliberate framing, "
        "believable materials and light, with calm tonal contrast. If people are present, retain "
        "natural proportions, skin, hands and expressions; no stock-photo gloss."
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
