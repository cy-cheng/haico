TYPST ?= typst
FONTS ?= ../../milestone2/slides_presentation/fonts

.PHONY: all data help

all: technical_evaluation.pdf

technical_evaluation.pdf: technical_evaluation.typ theme.typ data/technical.json
	$(TYPST) compile --font-path $(FONTS) technical_evaluation.typ technical_evaluation.pdf

data:
	python3 tools/make_data.py

help:
	@printf '%s\n' 'make        Build technical_evaluation.pdf' 'make data   Rewrite data/technical.json from ../technical/analysis/out and results'
