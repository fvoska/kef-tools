Stand-ins for the Omarchy shell's modules (qs.Commons, qs.Ui) and Quickshell,
with only what KEF Now's windows use, so `tests/qml/render.sh` can load and draw
them without the shell. They look roughly like the real ones; the shell decides
the real look. When a window uses something new from the shell, add it here with
the shell's name and signature.
