from greet import greet


def test_greet():
    # RED until cascade replaces hi → hello; the harness adds whitespace drift.
    assert greet("x") == "hello x"
