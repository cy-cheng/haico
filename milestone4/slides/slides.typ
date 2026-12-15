// From the haico root, run 'make -C milestone4/slides'.
#import "theme.typ": *
#import "figures.typ": *
#show: setup
#set document(title: "Waymark — Travel planning in group chats", author: "HAICO 2026, Group 4",
  description: "Milestone 4 final presentation, 16 December 2026")

#include "motivation.typ"
#include "system.typ"
#include "methods.typ"

// Keep this boundary in place when adding the team's five-minute section.
#divider("4", [Waymark], [Evaluation \ #em(plum)[Results]], [], plum, review-art())
#include "evaluation.typ"

#include "closing.typ"
