"""Report actual refresh traversal rather than sorted cycle membership."""
from .support import ArtifactCase


class RedirectTests(ArtifactCase):
    def graph(self, edges):
        for source, target in edges.items():
            destination = self.site_url+target.removesuffix('index.html')
            self.page(source, canonical=destination, extra=f'<meta http-equiv="refresh" content="0;url={destination}">')
        self.sitemap([self.site_url, *sorted({self.site_url+target.removesuffix('index.html') for target in edges.values()})])

    def cycles(self):
        result, report = self.check()
        self.assertNotEqual(result.returncode, 0)
        return [error for error in report['errors'] if error.startswith('redirect refresh cycle:')]

    def test_cycles_preserve_real_hops_independent_of_page_creation_order(self):
        for items in ([('a', 'c'), ('c', 'b'), ('b', 'a')], [('b', 'a'), ('c', 'b'), ('a', 'c')]):
            with self.subTest(items=items):
                self.graph({source+'/index.html': target+'/index.html' for source, target in items})
                self.assertEqual(self.cycles(), ['redirect refresh cycle: a/index.html -> c/index.html -> b/index.html -> a/index.html'])

    def test_shared_tails_do_not_repeat_or_reorder_a_cycle(self):
        self.graph({'0-start/index.html': 'c/index.html', 'other/index.html': 'b/index.html',
                    'a/index.html': 'c/index.html', 'c/index.html': 'b/index.html', 'b/index.html': 'a/index.html'})
        self.assertEqual(self.cycles(), ['redirect refresh cycle: a/index.html -> c/index.html -> b/index.html -> a/index.html'])

    def test_self_loops_and_separate_cycles_remain_explicit_and_stable(self):
        self.graph({'z/index.html': 'z/index.html', 'c/index.html': 'a/index.html', 'a/index.html': 'c/index.html'})
        self.assertEqual(self.cycles(), ['redirect refresh cycle: a/index.html -> c/index.html -> a/index.html',
                                        'redirect refresh cycle: z/index.html -> z/index.html'])
