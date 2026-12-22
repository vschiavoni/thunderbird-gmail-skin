# Writing checks

Run from the repository root. The regular suite includes the writing panel tests.
They use synthetic drafts and simulated responses.

```sh
node --test tests/compose.test.cjs
```

The Python suite also discovers an optional graphical test. Set
`THUNDER_G_TEST_BINARY` to the absolute path of a compatible Thunderbird executable.
For example, on macOS with Thunderbird 162 run

```sh
THUNDER_G_TEST_BINARY=/Applications/Thunderbird.app/Contents/MacOS/thunderbird \
  python3 -m unittest discover -s tests -p 'writing_native_test.py' -v
```

The test builds a disposable copy, starts a separate offline instance with a
temporary Local Folders profile and closes that instance automatically. It uses
a real editable frame and Thunderbird's editor with a simulated compose window
and LanguageTool response. It checks the Italian panel, preview and submitted
text, language persistence, cleanup, image protection, formatted corrections,
native undo and scrolling to an offscreen suggestion. It does not test delivery,
a live LanguageTool server or the full compose window startup sequence.
