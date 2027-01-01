"""Parse report documents and match the reviewed renderer grammar."""

from html.parser import HTMLParser
import math
import re

from .contract import AdmissionError, inspect_data, json_data


class Document(HTMLParser):
    def __init__(self, source):
        super().__init__(convert_charrefs=False)
        self.scripts = []
        self.tags = []
        self.current = None
        self.styles = []
        self.current_style = None
        self.feed(source)
        self.close()
        if self.current is not None:
            raise AdmissionError("unclosed script")

    def handle_starttag(self, tag, attrs):
        names = [name for name, _ in attrs]
        if len(set(names)) != len(names):
            raise AdmissionError("duplicate HTML attribute")
        attrs = dict(attrs)
        if any(name.lower().startswith("on") for name in attrs):
            raise AdmissionError("event handler attribute")
        self.tags.append((tag, attrs))
        if tag == "style":
            if self.current_style is not None:
                raise AdmissionError("nested style")
            self.current_style = []
            self.styles.append(self.current_style)
        if tag == "script":
            if self.current is not None:
                raise AdmissionError("nested script")
            self.current = {"attrs": attrs, "body": ""}
            self.scripts.append(self.current)

    def handle_data(self, value):
        if self.current_style is not None:
            self.current_style.append(value)
        if self.current is not None:
            self.current["body"] += value

    def handle_endtag(self, tag):
        if tag == "style":
            self.current_style = None
        if tag == "script":
            self.current = None


def executable_scripts(document):
    return [
        script
        for script in document.scripts
        if not script["attrs"].get("src")
        and script["attrs"].get("type", "")
        not in ("application/json", "application/ld+json")
    ]


def match_recipe_pattern(pattern, body, slots, product_base, report_path):
    """Match source literals and the existing finite parameter grammar."""
    if any(not re.fullmatch(r"__[A-Z][A-Z0-9_]+__", token) for token in slots):
        raise AdmissionError("invalid recipe token")
    parts = re.split("(" + "|".join(re.escape(token) for token in slots) + ")", pattern)
    tokens = []
    expressions = []
    for part in parts:
        if part in slots:
            tokens.append(part)
            expressions.append("(.*?)")
        else:
            expressions.append(re.escape(part))
    match = re.fullmatch("".join(expressions), body, re.S)
    if match is None:
        raise AdmissionError("executable body differs from reviewed renderer recipe")
    values = {}
    for token, value in zip(tokens, match.groups()):
        if token in values and values[token] != value:
            raise AdmissionError("inconsistent repeated renderer slot")
        values[token] = value
        policy = slots[token]
        if policy["kind"] == "literal":
            if value not in policy["values"]:
                raise AdmissionError("unreviewed executable expression")
        elif policy["kind"] == "number":
            if not re.fullmatch(r"\d+(?:\.\d+)?", value) or not math.isfinite(
                float(value)
            ):
                raise AdmissionError("unreviewed numeric expression")
            if not 0 <= float(value) <= policy["maximum"]:
                raise AdmissionError("renderer number exceeds budget")
        elif policy["kind"] == "json":
            if any(c in value for c in "<>&\u2028\u2029"):
                raise AdmissionError("script JSON is not safely serialized")
            parsed = json_data(value)
            inspect_data(parsed, product_base, report_path)
        else:
            raise AdmissionError("unknown recipe slot grammar")
    return values, len(tokens)
