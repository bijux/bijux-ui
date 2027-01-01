"""Compare a versioned build receipt with independently observed inputs."""


def compare(receipt: object, observed: object) -> None:
    """Reject mismatched build inputs or output without accessing a provider."""
    if not isinstance(receipt, dict) or not isinstance(observed, dict):
        raise ValueError('build receipt and observed state must be objects')
    if type(receipt.get('schema')) is not int or receipt['schema'] != 1 or receipt.get('line') != 'mkdocs':
        raise ValueError('unsupported MkDocs build receipt')
    required = {'configuration', 'input', 'git_history', 'bundle', 'output', 'interface', 'interface_sha256',
                'source', 'profile_sha256', 'platform', 'python', 'notice_sha256', 'packages'}
    if set(observed) != required or any(receipt.get(key) != observed[key] for key in required):
        raise ValueError('input, bundled assets or output differ from the build receipt')
