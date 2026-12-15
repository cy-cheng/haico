ROOT := ../..
FONTS := $(ROOT)/milestone2/slides_presentation/fonts
PDF := ../GROUP_4_MILESTONE_4_SLIDES.pdf
TYPST ?= typst
FLAGS := --root $(ROOT) --ignore-system-fonts --font-path $(FONTS)

.PHONY: all watch data
all:
	$(TYPST) compile $(FLAGS) slides.typ $(PDF)

watch:
	$(TYPST) watch $(FLAGS) slides.typ $(PDF)

# Rewrite data/technical.json from ../technical/analysis/out and ../technical/results, and
# data/prompts.json from the prompts in milestone3/apps/server/src and one logged run.
data:
	python3 tools/make_data.py
	python3 tools/make_prompts.py
