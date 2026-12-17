// ESLint rule `lero/anchor-precedence` (Task 1219, owner decision O1219-1, 2026-12-16).
//
// CodeQL `js/regex/missing-regexp-anchor`, its message "Misleading operator precedence", stopped pull request #36 after the push
// (alert 19, high): in `/^a|b|c/` the `^` binds to `a` only, and in `/a|b|c$/` the `$` binds to `c` only. CodeQL runs only on GitHub,
// so this rule holds its conditions locally and the pre-commit hook refuses the pattern before the push.
//
// Source: github/codeql, `shared/regex/codeql/regex/MissingRegExpAnchor.qll`, predicate `hasMisleadingAnchorPrecedence`
// (arms: `HostnameRegexp.qll` `isLeftArmTerm` and `isRightArmTerm`), read 2026-12-16. A pattern is reported when
//  1. it has at least two top-level alternatives and none of them is empty;
//  2. it has no interior anchor: a `^` or `$` that is neither on the left arm (first term of the first alternative, and so on
//     down) nor on the right arm (last term of the last alternative, and so on down) of the pattern;
//  3. no alternative is exactly an anchor and a group, as in `^(foo|bar)|baz`, unless another alternative is a bare group;
//  4. the first alternative starts with `^` and holds a letter, and some other alternative holds a letter, and no other
//     alternative starts with a word boundary or a lookbehind; or the last alternative ends with `$` and holds a letter, and some
//     other alternative holds a letter, and no other alternative ends with a word boundary or a lookahead.
// A "letter" is a literal character A-Z or a-z, also inside a character class; an escape class such as `\d` is none.
// A pattern the parser refuses is reported too, never skipped. Where CodeQL leaves a pattern out because it is the
// argument of a `replace` call, this rule does not: the replacement is rewritten with two checks or a group.
// A pattern given to `new RegExp` as text is not read: it is no `Literal`.
import { RegExpParser, visitRegExpAST } from '@eslint-community/regexpp';

const parser = new RegExpParser({ ecmaVersion: 2025 });

const isAnchor = (element) => element.type === 'Assertion' && (element.kind === 'start' || element.kind === 'end');
const isGroup = (element) => element.type === 'Group' || element.type === 'CapturingGroup';

/** Whether a node of the parsed pattern holds a literal letter. */
function hasLetter(node) {
  let found = false;
  visitRegExpAST(node, {
    onCharacterEnter(character) {
      if (character.value >= 0x41 && character.value <= 0x5a) found = true;
      if (character.value >= 0x61 && character.value <= 0x7a) found = true;
    },
  });
  return found;
}

/** An interior anchor under `alternatives`: one that is neither on the left nor on the right arm of the pattern. */
function hasInteriorAnchor(alternatives, left, right) {
  // CodeQL's tree has an alternation only with two alternatives or more; a single one is its sequence.
  return alternatives.some((alternative, index) => {
    const first = left && index === 0;
    const last = right && index === alternatives.length - 1;
    return alternative.elements.some((element, position) => {
      const edgeLeft = first && position === 0;
      const edgeRight = last && position === alternative.elements.length - 1;
      return interiorIn(element, edgeLeft, edgeRight);
    });
  });
}

function interiorIn(element, left, right) {
  if (isAnchor(element)) return !left && !right;
  if (element.type === 'Quantifier') return interiorIn(element.element, left, right);
  if (isGroup(element) || (element.type === 'Assertion' && (element.kind === 'lookahead' || element.kind === 'lookbehind'))) {
    return hasInteriorAnchor(element.alternatives, left, right);
  }
  return false;
}

/** Every "Misleading operator precedence" finding of a pattern: the raw text of the anchored alternative and its side. */
export function misleadingAnchors(pattern, flags = '') {
  const tree = parser.parsePattern(pattern, 0, pattern.length, { unicode: flags.includes('u'), unicodeSets: flags.includes('v') });
  const alternatives = tree.alternatives;
  if (alternatives.length < 2) return [];
  if (alternatives.some((alternative) => alternative.elements.length === 0)) return [];
  if (hasInteriorAnchor(alternatives, true, true)) return [];
  const anchoredGroup = (alternative) => alternative.elements.length === 2 && alternative.elements.some(isAnchor) && alternative.elements.some(isGroup);
  const bareGroup = (alternative) => alternative.elements.length === 1 && isGroup(alternative.elements[0]);
  if (alternatives.some(anchoredGroup) && !alternatives.some(bareGroup)) return [];

  // CodeQL reads the pseudo anchor of an alternative only when the alternative is a sequence of two terms or more.
  const startsLoose = (alternative) => alternative.elements.length >= 2
    && (alternative.elements[0].type === 'Assertion' && ['word', 'lookbehind'].includes(alternative.elements[0].kind));
  const endsLoose = (alternative) => alternative.elements.length >= 2
    && (alternative.elements.at(-1).type === 'Assertion' && ['word', 'lookahead'].includes(alternative.elements.at(-1).kind));

  const found = [];
  const first = alternatives[0];
  const others = alternatives.slice(1);
  if (first.elements.length >= 2 && first.elements[0].type === 'Assertion' && first.elements[0].kind === 'start'
    && hasLetter(first) && others.some(hasLetter) && !others.some(startsLoose)) {
    found.push({ raw: first.raw, side: 'beginning' });
  }
  const last = alternatives.at(-1);
  const before = alternatives.slice(0, -1);
  if (last.elements.length >= 2 && last.elements.at(-1).type === 'Assertion' && last.elements.at(-1).kind === 'end'
    && hasLetter(last) && before.some(hasLetter) && !before.some(endsLoose)) {
    found.push({ raw: last.raw, side: 'end' });
  }
  return found;
}

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Refuse a regular expression whose ^ or $ binds to one alternative only (CodeQL js/regex/missing-regexp-anchor, Task 1219).',
    },
    schema: [],
    messages: {
      misleading: "Misleading operator precedence. The subexpression '{{raw}}' is anchored at the {{side}}, but the other parts of this regular expression are not. "
        + 'Write two checks, or group the alternatives: /^(?:a|b)$/ (CodeQL js/regex/missing-regexp-anchor).',
      unparsable: 'The regular expression cannot be parsed, so its anchors cannot be checked: {{reason}} (Task 1219, lero/anchor-precedence).',
    },
  },
  create(context) {
    return {
      Literal(node) {
        if (!node.regex) return;
        const { pattern, flags } = node.regex;
        let findings;
        try {
          findings = misleadingAnchors(pattern, flags);
        } catch (error) {
          context.report({ node, messageId: 'unparsable', data: { reason: error instanceof Error ? error.message : String(error) } });
          return;
        }
        for (const finding of findings) context.report({ node, messageId: 'misleading', data: finding });
      },
    };
  },
};

export default rule;
