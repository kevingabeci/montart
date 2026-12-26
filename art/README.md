# The Bird

`make.py` draws the Montart bird, its moves and the opening, and writes `scene.rml` for the [Rive](https://rive.app) command line tool. The app only uses the finished `Resources/montart.riv`.

```bash
cd art
python3 make.py
rive . --verify
rive . --publish && cp build/montart.riv ../Resources/montart.riv
```

`look.sh` puts frames of any move on one sheet, for example `bash look.sh Bird sheet.jpg 6 black 100 busy=true 140 160`.
