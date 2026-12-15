ROOT := ../..
FONTS := $(ROOT)/milestone2/slides_presentation/fonts
PDF := ../GROUP_4_MILESTONE_4_SLIDES.pdf
FLAGS := --root $(ROOT) --ignore-system-fonts --font-path $(FONTS)

.PHONY: all watch
all:
	typst compile $(FLAGS) slides.typ $(PDF)

watch:
	typst watch $(FLAGS) slides.typ $(PDF)
