# Yazi keymap unified checklist

Generated from embedded keymap-default.toml [mgr].

Status: wired-g1-single = list-focus single key live; partial = family known; deferred = needs Villa decision.

| on | run | status | desc |
|---|---|---|---|
| <Esc> | escape | partial | Exit visual mode, clear selection, or exit view |
| <C-[> | escape | partial | Exit visual mode, clear selection, or exit view |
| q | quit | wired-g1-single | Quit the process |
| Q | quit --no-cwd-file | wired-g1-single | Quit without outputting cwd-file |
| <C-c> | close | partial | Close the current tab, or quit if it's last |
| <C-z> | suspend | deferred | Suspend the process |
| k | arrow prev | wired-g1-single | Previous file |
| j | arrow next | wired-g1-single | Next file |
| <Up> | arrow prev | partial | Previous file |
| <Down> | arrow next | partial | Next file |
| g  g | arrow top | partial | Go to top |
| G | arrow bot | wired-g1-single | Go to bottom |
| <Home> | arrow top | partial | Go to top |
| <End> | arrow bot | partial | Go to bottom |
| <C-u> | arrow -50% | partial | Move cursor up half page |
| <C-d> | arrow 50% | partial | Move cursor down half page |
| <C-b> | arrow -100% | partial | Move cursor up one page |
| <C-f> | arrow 100% | partial | Move cursor down one page |
| <S-PageUp> | arrow -50% | partial | Move cursor up half page |
| <S-PageDown> | arrow 50% | partial | Move cursor down half page |
| <PageUp> | arrow -100% | partial | Move cursor up one page |
| <PageDown> | arrow 100% | partial | Move cursor down one page |
| h | leave | wired-g1-single | Back to the parent directory |
| l | enter | wired-g1-single | Enter the child directory |
| <Left> | leave | partial | Back to the parent directory |
| <Right> | enter | partial | Enter the child directory |
| H | back | wired-g1-single | Back to previous directory |
| L | forward | wired-g1-single | Forward to next directory |
| <Space> | toggle, arrow 1 | deferred | Toggle the current selection state |
| <C-a> | toggle_all --state=on | deferred | Select all files |
| <C-r> | toggle_all | deferred | Invert selection of all files |
| v | visual_mode | deferred | Enter visual mode (selection mode) |
| V | visual_mode --unset | deferred | Enter visual mode (unset mode) |
| K | seek -5 | deferred | Seek up 5 units in the preview |
| J | seek 5 | deferred | Seek down 5 units in the preview |
| <Tab> | spot | deferred | Spot hovered file |
| o | open | wired-g1-single | Open selected files |
| O | open --interactive | wired-g1-single | Open selected files interactively |
| <Enter> | open | partial | Open selected files |
| <S-Enter> | open --interactive | partial | Open selected files interactively |
| y | yank | wired-g1-single | Yank selected files (copy) |
| x | yank --cut | wired-g1-single | Yank selected files (cut) |
| p | paste | wired-g1-single | Paste yanked files |
| P | paste --force | wired-g1-single | Paste yanked files (overwrite if the destination exists) |
| - | link | deferred | Symlink the absolute path of yanked files |
| _ | link --relative | deferred | Symlink the relative path of yanked files |
| <C--> | hardlink | deferred | Hardlink yanked files |
| Y | unyank | deferred | Cancel the yank status |
| X | unyank | deferred | Cancel the yank status |
| d | remove | wired-g1-single | Trash selected files |
| D | remove --permanently | wired-g1-single | Permanently delete selected files |
| a | create | deferred | Create a file (ends with / for directories) |
| A | bulk_create | deferred | Bulk create files |
| r | rename --cursor=before_ext | wired-g1-single | Rename selected file(s) |
| ; | shell --interactive | deferred | Run a shell command |
| : | shell --block --interactive | deferred | Run a shell command (block until finishes) |
| . | hidden toggle | deferred | Toggle the visibility of hidden files |
| s | plugin fd | deferred | Search files by name via fd |
| S | plugin rg | deferred | Search files by content via ripgrep |
| <C-s> | escape --search | partial | Cancel the ongoing search |
| z | plugin fzf | deferred | Jump to a file/directory via fzf |
| Z | plugin zoxide | deferred | Jump to a directory via zoxide |
| m  s | linemode size | deferred | Linemode: size |
| m  p | linemode permissions | deferred | Linemode: permissions |
| m  b | linemode btime | deferred | Linemode: btime |
| m  m | linemode mtime | deferred | Linemode: mtime |
| m  o | linemode owner | deferred | Linemode: owner |
| m  n | linemode none | deferred | Linemode: none |
| c  c | copy path | deferred | Copy file path |
| c  C | copy url | deferred | Copy file URL |
| c  d | copy dirpath | deferred | Copy directory path |
| c  D | copy dirurl | deferred | Copy directory URL |
| c  f | copy filename | deferred | Copy filename |
| c  n | copy name_without_ext | deferred | Copy filename without extension |
| f | filter --smart | deferred | Filter files |
| / | find --smart | deferred | Find next file |
| ? | find --previous --smart | deferred | Find previous file |
| n | find_arrow | deferred | Next found |
| N | find_arrow --previous | deferred | Previous found |
| m | sort mtime --reverse=no, linemode mtime | deferred | Sort by modified time |
| M | sort mtime --reverse=yes, linemode mtime | deferred | Sort by modified time (reverse) |
| b | sort btime --reverse=no, linemode btime | deferred | Sort by birth time |
| B | sort btime --reverse=yes, linemode btime | deferred | Sort by birth time (reverse) |
| e | sort extension --reverse=no | deferred | Sort by extension |
| E | sort extension --reverse=yes | deferred | Sort by extension (reverse) |
| a | sort alphabetical --reverse=no | deferred | Sort alphabetically |
| A | sort alphabetical --reverse=yes | deferred | Sort alphabetically (reverse) |
| n | sort natural --reverse=no | deferred | Sort naturally |
| N | sort natural --reverse=yes | deferred | Sort naturally (reverse) |
| s | sort size --reverse=no, linemode size | deferred | Sort by size |
| S | sort size --reverse=yes, linemode size | deferred | Sort by size (reverse) |
| r | sort random --reverse=no | deferred | Sort randomly |
| g  h | cd ~ | partial | Go home |
| g  c | cd ~/.config | partial | Go to ~/.config |
| g  d | cd ~/Downloads | partial | Go to ~/Downloads |
| g  t | plugin trash | deferred | Go to trash bin |
| g  <Space> | cd --interactive | partial | Jump interactively |
| g  f | follow | deferred | Follow hovered symlink |
| t  t | tab_create --current | partial | Create a new tab in CWD |
| t  r | tab_rename --interactive | deferred | Rename current tab |
| 1 | tab_switch 0 | deferred | Switch to first tab |
| 2 | tab_switch 1 | deferred | Switch to second tab |
| 3 | tab_switch 2 | deferred | Switch to third tab |
| 4 | tab_switch 3 | deferred | Switch to fourth tab |
| 5 | tab_switch 4 | deferred | Switch to fifth tab |
| 6 | tab_switch 5 | deferred | Switch to sixth tab |
| 7 | tab_switch 6 | deferred | Switch to seventh tab |
| 8 | tab_switch 7 | deferred | Switch to eighth tab |
| 9 | tab_switch 8 | deferred | Switch to ninth tab |
| [ | tab_switch -1 --relative | deferred | Switch to previous tab |
| ] | tab_switch 1 --relative | deferred | Switch to next tab |
| { | tab_swap -1 | deferred | Swap current tab with previous tab |
| } | tab_swap 1 | deferred | Swap current tab with next tab |
| w | tasks:show | deferred | Show task manager |
| ~ | help | deferred | Open help |
| <F1> | help | deferred | Open help |
