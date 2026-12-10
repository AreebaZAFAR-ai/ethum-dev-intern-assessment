def solution(rules):
    """Return the hidden word described by rules like "P>E", or "IMPOSSIBLE"."""
    # Step 1: remove duplicate rules, so "A>B", "A>B" counts as one rule.
    unique_rules = set(rules)

    # An empty rules list describes no word.
    if not unique_rules:
        return "IMPOSSIBLE"

    succ = {}        # succ[X] = the letter right after X
    pred = {}        # pred[Y] = the letter right before Y
    letters = set()  # every letter seen in any rule

    # Step 2: build the successor/predecessor maps, one pass over the rules.
    for rule in unique_rules:
        x, y = rule[0], rule[2]  # "X>Y" -> x = "X", y = "Y"

        # A letter cannot come right after itself.
        if x == y:
            return "IMPOSSIBLE"

        # X already has a different letter after it -> contradiction.
        if x in succ and succ[x] != y:
            return "IMPOSSIBLE"

        # Y already has a different letter before it -> contradiction.
        if y in pred and pred[y] != x:
            return "IMPOSSIBLE"

        succ[x] = y
        pred[y] = x
        letters.add(x)
        letters.add(y)

    # Step 3: the word must start at exactly one letter with no predecessor.
    # 0 starts means everything is a cycle; 2+ starts means separate words.
    starts = [letter for letter in letters if letter not in pred]
    if len(starts) != 1:
        return "IMPOSSIBLE"

    # Step 4: walk from the start letter, following successors.
    word = []
    current = starts[0]
    while current is not None:
        word.append(current)
        current = succ.get(current)  # None when we reach the last letter

    # Step 5: the walk must cover every letter. If not, some letters sit in
    # a separate cycle that is not connected to the chain.
    if len(word) != len(letters):
        return "IMPOSSIBLE"

    return "".join(word)
