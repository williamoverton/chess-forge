# Chess Forge

*Invent a chess variant. Play it online with friends.*

![Chess Forge banner with its lime-green rook](docs/chess-forge-banner.svg)

What if captures left cracks in the board? Or three armies fought over the same crown? Describe the rules and Chess Forge makes a game you can try, tweak, and play with friends. Games are for two to four people, with no accounts or AI opponents: the AI writes the game, and you play it.

## Contents

- [Play with friends](#play-with-friends)
- [Design a variant](#design-a-variant)
- [What the AI builds](#what-the-ai-builds)
- [Setup](#setup)

## Play with friends

Pick a published variant, open a room, and send your friends the link. They can claim a seat or watch. The game starts when all seats are filled. Missed a turn? Scrub back through the board history without interrupting live play.

## Design a variant

Give your game a title, choose the player counts it should support, and describe the rules. Start with an odd idea or spell out every move. For example, try this for two players:

> Bishops are owls that jump exactly two squares diagonally. Knights are foxes that can step one square diagonally or move two clear squares straight forward. Keep the other pieces and win by capturing the opposing king.

Play every seat in a private draft to see how it feels. Ask the AI to fix a rule, or publish when you're ready to invite friends. You can also fork a game from the library without changing the original.

## What the AI builds

The AI writes both the playable rules and a rulebook for your table. It can try moves in specific positions, and Chess Forge checks the opening and samples play for each requested player count before accepting the draft. The checks catch implementation problems, not whether the owls are overpowered. That's what a playtest is for.

The game code runs in a server sandbox. Once a variant is published, you don't need the AI to play it.

## Setup

[Run Chess Forge locally or on your own server](docs/setup.md).
