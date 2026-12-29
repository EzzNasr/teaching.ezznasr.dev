"""
How to read back what a generated assignment page already holds.
"""

import re


ASSIGN_PROMPT_RE = re.compile(r'<p class="lede">(.*?)</p>', re.DOTALL)
SUBMIT_MODE_RE = re.compile(r'data-mode="([a-z]+)"')
ASSIGN_QUESTIONS_RE = re.compile(r'id="assign-questions">\s*(\{.*?\})\s*</script>', re.DOTALL)
