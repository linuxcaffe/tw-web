---
title: "The command bar"
category: "Working with tasks"
summary: "Type any task command or filter: what runs in place and what opens the console"
---
# The command bar

Sometimes it's quicker to type it.
The command bar takes anything you'd type after `task` in a terminal, and does the right thing with it.

Click the ⇅ button at the left of the filter inputs (or press `f`, then `Enter`), and the four inputs give way to one long one.

▶ [Watch the command bar on a phone](https://github.com/user-attachments/assets/779554b7-d4f8-48bb-967e-f5c882132f63) (video, 47 s, on GitHub)

## Two kinds of line

**A filter** on its own, with no command word, becomes the List's filter:

```
due.before:eow +work
(project:home or project:garden) -later
/dentist/
```

The List shows what `task <that> list` would, and the filter stays until you clear it (its **×**, or `Esc`).
From another view, tw-web takes you to the List to show it.

**A command** runs in the console, a real terminal that opens under the nav bar:

```
add Clean the kitchen due:tomorrow
253 mod project:home
ghistory.monthly
diag
```

It runs just as it would in a shell, so your hooks run, prompts get answered, and colours and charts look right.
When it's done, the console says `[done]`; press any key to close it, and the view refreshes to show what changed.

## Finding a task with `fzf`

`fzf` opens a picker in the console, with your open tasks in it.
Keep typing, and the list shrinks to what fits, even from bits of words: `grn hs` finds "Paint the greenhouse".

```
fzf
fzf garden
+work fzf report
```

Words after `fzf` start the search, and `+tag`, `-tag` or `name:value` narrow the list first.
It follows the context chosen in the nav bar.

| Key | |
|---|---|
| `Enter` | show the task |
| `Ctrl-E` | edit it |
| `Ctrl-S` | start it, or stop it |
| `Ctrl-X` | mark it done |
| `Tab` | choose more than one |
| `Ctrl-A` | every task, whatever the context, finished ones too |
| `Ctrl-O` | back to the open ones |
| `Esc` | leave, changing nothing |

It needs [fzf](https://github.com/junegunn/fzf) and `tw-fzf` on the computer tw-web runs on.
Without them, `fzf` is a filter like any other word.

## What counts as a command

A command word is anything Taskwarrior itself would take as one:

- a command or report, your own custom reports included (`ghistory`, `next`, `mylist`)
- an alias from your taskrc, if there is a command in what it stands for (`rm`, for `delete`)
- an abbreviation long enough to name just one command, at least `abbreviation.minimum` letters (2 by default)

So `mod` and `proj` are commands, but `co` is read as a filter, since it could be `columns`, `config`, `count` and more.
The **Commands** tab of this Help lists every command `task` knows here, yours included.

An alias for a filter is a filter. With `alias.shop=description.has:'^(buy|get)'` in your taskrc, `shop` filters the List,
`shop project:home` narrows it further, and the filter shown is what `shop` stands for.
After adding an alias, reload the page.

Task replaces an alias wherever it stands on the line, so with that one, `add go to the shop` makes a task called "go to the".
Choose names you wouldn't use in a task, or put `--` before the text: `add +errand -- go to the shop`.
The Add dialog isn't affected.

A line starting with a task ID (`253 done`) is a command too. An ID alone shows the task's information.
With Taskwarrior 2.7 and `pager.info=less -FRX` in your taskrc, it starts at the top: the arrow keys and `Space`
move through it, and `q` closes the console.

## Confirmations

Changing many tasks at once asks first, as it does in a shell:

```
+later modify wait:monday
```

opens the console, and Taskwarrior asks "Modify 12 tasks?" there.
You answer in the console; your `bulk` and `confirmation` settings apply as usual.
See [Configuration](../taskwarrior/configuration.md).

## History

`↑` and `↓` step through the lines you've typed before, as in a shell.

## Back to the inputs

Click ⇅ again to go back to the four filter inputs.
Switching either way starts clean: the command bar empties the inputs, and going back empties the command bar.

## See also

- [The terminal console](console.md)
- [Filtering](filter-bar.md)
- [Syntax](../taskwarrior/syntax.md), for how `task` reads a command line
