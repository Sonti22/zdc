import { GraphQLError, Kind } from 'graphql';
import type { SelectionSetNode, ValidationRule } from 'graphql';

/** Count expanded fragment selections as well as directly written fields. */
export const queryLimits: ValidationRule = (context) => {
  let fields = 0;
  let reported = false;
  const walk = (
    selections: SelectionSetNode,
    depth: number,
    fragments: Set<string>,
  ): void => {
    if (reported) return;
    for (const selection of selections.selections) {
      if (selection.kind === Kind.FIELD) {
        fields += 1;
        if (depth >= 8 || fields > 200) {
          reported = true;
          context.reportError(
            new GraphQLError('Query exceeds depth (8) or field (200) limit', {
              nodes: selection,
              extensions: { code: 'GRAPHQL_VALIDATION_FAILED' },
            }),
          );
          return;
        }
        if (selection.selectionSet) {
          walk(selection.selectionSet, depth + 1, fragments);
        }
      } else if (selection.kind === Kind.INLINE_FRAGMENT) {
        walk(selection.selectionSet, depth, fragments);
      } else if (!fragments.has(selection.name.value)) {
        const fragment = context.getFragment(selection.name.value);
        if (fragment) {
          walk(
            fragment.selectionSet,
            depth,
            new Set([...fragments, selection.name.value]),
          );
        }
      }
      if (reported) return;
    }
  };
  return {
    OperationDefinition(node) {
      walk(node.selectionSet, 0, new Set());
    },
  };
};
