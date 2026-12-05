#!/usr/bin/env python3
"""Builds the static website pages from one template (header, demo button, sponsor banner and footer on every page).
Edit the page bodies below, then run: python3 site/build.py   (writes site/*.html; style in site/style.css)."""
import json
import re
from datetime import datetime, timezone
from xml.etree import ElementTree as ET
from html import escape, unescape
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = 'https://github.com/boart31-ctrl/DCC-AI'
# Public tables host (docs/PUBLIC_HOSTING.md). Start buttons point to start.html; once APP answers, a tiny script on
# every page switches them to APP + '/start' by itself (no rebuild needed when the host goes live).
APP = 'https://play.crawlontv.com'
DOMAIN = 'https://crawlontv.com'
START = 'start.html'
KOFI = 'https://ko-fi.com/crawlerdavid'
# Bug reports and questions. Empty = GitHub issues until David sends the Discord invite.
DISCORD = 'https://discord.gg/J7UTaFTfa'
BUGS = DISCORD or REPO + '/issues'
BUGS_WHERE = 'on our Discord' if DISCORD else 'on GitHub'
APP_PROBE = '''<script>
{const A='%s';fetch(A+'/api/info',{mode:'no-cors',cache:'no-store'}).then(()=>{for(const a of document.querySelectorAll('a[data-start]'))a.href=A+'/start';for(const e of document.querySelectorAll('[data-live]'))e.hidden=false;for(const e of document.querySelectorAll('[data-soon]'))e.hidden=true;}).catch(()=>{});}
</script>''' % APP
NAV = [('how.html', 'How it works'), ('adventure.html', 'Adventure'), ('monsters.html', 'Monsters'), ('guides.html', 'Guides'),
       ('voice.html', 'Voice'), ('dcc.html', 'CarlRPG'), ('book.html', 'Play your book'), ('share.html', 'Share'), ('faq.html', 'FAQ'), ('about.html', 'About')]

HEAD = '''<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<link rel="canonical" href="{url}">
<meta property="og:type" content="website">
<meta property="og:url" content="{url}">
<meta property="og:title" content="{title}">
<meta property="og:description" content="{desc}">
<meta property="og:image" content="{image}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="CrawlOnTV game night with a shared television and phones">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="{title}">
<meta name="twitter:description" content="{desc}">
<meta name="twitter:image" content="{image}">
{schema}
<meta name="description" content="{desc}">
<link rel="icon" href="/favicon.ico?tv-d20" sizes="16x16 32x32 48x48">
<link rel="icon" href="/img/brand/icon-16.png" type="image/png" sizes="16x16">
<link rel="icon" href="/img/brand/icon-32.png" type="image/png" sizes="32x32">
<link rel="icon" href="/favicon.svg?tv-d20" type="image/svg+xml" sizes="any">
<link rel="apple-touch-icon" href="/img/brand/icon-180.png">
<meta name="theme-color" content="#0a0614">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Bungee&family=Atkinson+Hyperlegible:wght@400;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="style.css">
</head>
<body>
<nav><div class="wrap">
<a class="logo" href="index.html"><img src="img/brand/wordmark.svg" alt="CrawlOnTV" width="64" height="64"></a>
<div class="links">{links}</div>
<a class="btn ghost demo" href="demo.html">Demo</a><a class="btn demo" data-start href="{start}">Start a table</a>
</div></nav>
'''

FOOT = '''<section class="band sponsor"><div class="wrap coffee">
<div><h2 style="margin-bottom:.3em">Free forever. Coffee welcome.</h2><p style="margin:0;color:var(--mute)">Donations cover hosting and the voice plan. Nothing is locked behind them.</p></div>
<div class="row"><a class="btn" href="{kofi}">Buy me a coffee</a></div>
</div></section>
<footer class="band"><div class="wrap cols">
<div><b style="color:var(--ink)">CrawlOnTV</b><br>Free and open source (MIT). Starter-pack licence is listed in the repository.</div>
<div>Unofficial fan project. Not affiliated with Matt Dinniman, Renegade Game Studios or Wizards of the Coast. Includes material from the System Reference Document 5.2.1 under CC BY 4.0.</div>
<div><a href="{repo}">GitHub</a> · <a href="{bugs}">Discord · report a bug</a> · <a href="faq.html">FAQ</a> · <a href="about.html">About</a> · <a href="privacy.html">Privacy</a></div>
</div></footer>
{probe}
{script}
</body>
</html>
'''


SITEMAP = HERE / 'sitemap.xml'
NS = 'http://www.sitemaps.org/schemas/sitemap/0.9'
last_modified = {}
if SITEMAP.exists():
    for entry in ET.parse(SITEMAP).getroot():
        last_modified[entry.findtext(f'{{{NS}}}loc')] = entry.findtext(f'{{{NS}}}lastmod')
page_dates = {}


def canonical(file):
    return DOMAIN + '/' + ('' if file == 'index.html' else file.removesuffix('.html'))


def page(file, title, desc, body, script='', schema=None):
    links = ''.join(f'<a href="{h}"{" aria-current=page" if h == file else ""}>{t}</a>' for h, t in NAV)
    body = body.replace('__BUGS__', BUGS).replace('__KOFI__', KOFI)
    structured = ''
    if schema:
        payload = json.dumps({'@context': 'https://schema.org', **schema}, ensure_ascii=False).replace('<', r'\u003c')
        structured = f'<script type="application/ld+json">{payload}</script>'
    html = HEAD.format(schema=structured, url=canonical(file), image=DOMAIN + '/img/game-night-preview.jpg', title=escape(title + " · CrawlOnTV"), desc=escape(desc), links=links, start=START) + body + FOOT.format(repo=REPO, script=script, kofi=KOFI, probe=APP_PROBE, bugs=BUGS)
    if '/' in file:
        prefix = '../' * (len(Path(file).parts) - 1)
        html = re.sub(r'(?:href|src|poster)="(?![a-z]+:|/|#)', lambda match: match.group() + prefix, html)
    target = HERE / file
    url = canonical(file)
    unchanged = target.exists() and target.read_text(encoding='utf-8') == html
    today = datetime.now(timezone.utc).date().isoformat()
    page_dates[url] = last_modified.get(url, today) if unchanged else today
    if not unchanged:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(html, encoding='utf-8')


def head(h1, lede):
    return f'<header class="band pagehead"><div class="wrap"><h1>{h1}</h1><p class="lede">{lede}</p></div></header>\n'


def shot(src, alt, cap=''):
    return f'<img class="shot" loading="lazy" src="img/guide/{src}" alt="{escape(alt)}">' + (f'<p class="cap">{cap}</p>' if cap else '')


VIDEO = '<video controls preload="metadata" poster="video/poster.webp" src="video/how-it-works.mp4"></video><p class="cap">86 seconds, recorded from the real app running the starter adventure. No sound in this cut: the System voice plays from the GM laptop.</p>'

# ---------------------------------------------------------------- home
HERO_TV = '''<div class="herovid">
<video id="hero-video" autoplay muted loop playsinline preload="metadata" poster="video/trailer_poster.webp" src="video/trailer.mp4" aria-label="CrawlOnTV trailer: TV, phones and GM desk in action"></video>
<button type="button" class="btn sound" id="hero-sound">Play with sound</button>
</div>'''
HERO_JS = '''<script>
{
const v=document.getElementById('hero-video'),b=document.getElementById('hero-sound');
if(v&&b){b.addEventListener('click',()=>{v.muted=false;v.currentTime=0;v.loop=false;v.controls=true;v.play().catch(()=>{});b.hidden=true;});
if(matchMedia('(prefers-reduced-motion: reduce)').matches){v.removeAttribute('autoplay');v.pause();}}
}
</script>'''

page('index.html', 'Dungeon Crawler Carl RPG table companion', 'Run the Dungeon Crawler Carl RPG or 5e in person with a shared TV, a GM laptop and phone sheets. Free, unofficial and open source. No account needed.', f'''
<header class="band"><div class="wrap hero">
<div>
<h1>Your TV is the dungeon. Your phones are the crawlers.</h1>
<p class="lede">A free, open-source game-show layer for in-person tabletop RPG nights. The System announces bosses, hands out loot boxes and achievements, and the audience chat roasts your every move. You keep the friends at the table.</p>
<div class="row"><a class="btn" data-start href="{START}">Start a table</a><a class="btn ghost" href="adventure.html">Starter adventure</a></div>
<p style="margin-top:12px;font-size:15px;color:var(--mute)">No account, no password: your table link is your key. <a href="start.html">How it works</a></p>
<p style="margin-top:16px;font-size:15px;color:var(--mute)">Roll real dice or tap digital ones on the phone. Runs in any browser. Unofficial companion for Dungeon Crawler Carl RPG and 5e tables, or your own LitRPG world.</p>
</div>
{HERO_TV}
</div></header>
<section class="band alt"><div class="wrap">
<div class="two game-night" id="game-night"><div>
<h2>A companion for your game night</h2>
<p>CrawlOnTV is a free, unofficial companion for the Dungeon Crawler Carl RPG and for 5e. When everyone plays in the same room, one TV can show the map, the monster at the door or the result of a roll. The GM keeps the encounter notes on a laptop. Each player opens a character sheet on their phone and can choose between rolling at the table and tapping the dice on screen.</p>
<p>For a first session, open a table and load Hotel Abyss. The starter adventure includes characters, maps and voiced introductions. You can listen to the opening together, then let the players decide how to get past the front desk. Reveal the next scene on the TV when they reach it.</p>
<p>If you own the rulebook, use the <a href="dcc.html">private campaign guide</a> to bring your own session notes. The public starter contains original encounters. Nobody needs an account to join, and the engine is open source if you want to host the table yourself.</p>
<p><a href="in-person.html">Set up your TV</a> · <a href="compare.html">Compare CarlRPG tools</a></p>
</div><img class="game-night-art" src="img/key-art.webp" width="1920" height="1080" loading="lazy" decoding="async" alt="Friends around a table with dice and phones while a boss appears on their TV."></div>
<h2>Start here</h2>
<div class="cards3">
<a href="dcc.html"><b>Run the Dungeon Crawler Carl RPG</b><span>Own the Dungeon Crawler Carl RPG books? Type their monsters and bosses into your own private campaign.</span></a>
<a href="demo.html"><b>See it running</b><span>Watch the CrawlOnTV trailer and a full example from the starter adventure.</span></a>
<a href="adventure.html"><b>Play tonight</b><span>Check-In at the Hotel Abyss: a 4-hour one-shot with four ready crawlers. The System reads every page.</span></a>
<a href="guides.html"><b>Learn the desk</b><span>Short guides for prep, adventures, maps, combat, loot, sound and voice, with screenshots.</span></a>
<a href="monsters.html"><b>Meet the monsters</b><span>36 homebrew monsters and 6 bosses, each with art and a System intro.</span></a>
<a href="book.html"><b>Play your book</b><span>Turn your favourite LitRPG into a campaign with your own AI and private notes.</span></a>
</div>
</div></section>
''', HERO_JS, schema={'@type': 'SoftwareApplication', 'name': 'CrawlOnTV', 'applicationCategory': 'GameApplication',
                      'operatingSystem': 'Web', 'offers': {'@type': 'Offer', 'price': '0', 'priceCurrency': 'USD'}})

# ---------------------------------------------------------------- how
page('how.html', 'How it works', 'Three screens, one show: TV, GM laptop, phones.', head('How it works', 'Three screens, one show. Nothing to install: everyone opens a link.') + f'''
<section class="band" style="padding-top:20px"><div class="wrap">
{VIDEO}
<div class="devices">
<div class="dev"><img width="96" height="68" src="img/brand/tv.svg" alt=""><h3>TV = the show</h3><p>Boss intros, maps with fog of war, loot box reveals, combat log, crawler counter and a live audience chat. Pictures first, very little text.</p></div>
<div class="dev"><img width="96" height="68" src="img/brand/laptop.svg" alt=""><h3>Laptop = GM desk</h3><p>Prep, encounters, rolls, rewards, sound board and the System voice. Nothing reaches the TV until you press the button.</p></div>
<div class="dev"><img width="96" height="68" src="img/brand/phones.svg" alt=""><h3>Phones = character sheets</h3><p>Each player lands on their own crawler: skills with bonuses, inventory, spells, a map, messages, and only the combat buttons that make sense right now.</p></div>
</div>
</div></section>
<section class="band alt"><div class="wrap two">
<div>
<h3>What a night gets you</h3>
<ul class="ticks">
<li>Phase-based combat: mobs declare, crawlers evade, hits land, crawlers strike. Near misses and crits get a System line.</li>
<li>Dice your way: physical dice typed into the phone with a confirm step, or digital dice rolled on the phone. Bonuses are added for you.</li>
<li>Loot boxes and achievements handed out in two clicks, with suggestions that fit the moment</li>
<li>Boss fights with intros, phases and a live difficulty bar</li>
<li>Chases and races, random tables, a crowd and NPC generator</li>
<li>Snapshots before every fight and at session end, plus one-file export</li>
<li>English, with Czech for TV and phones in beta</li>
</ul>
</div>
<div>
<h3>What it is not</h3>
<ul class="ticks">
<li>Not a virtual tabletop. It is built for one table, one TV and the people around it. Online play may come later.</li>
<li>Not a rulebook. Rules stay in the books you own; the app runs the bookkeeping.</li>
<li>Not a subscription. No accounts, no paywall, no ads.</li>
</ul>
<h3 style="margin-top:24px">What you need</h3>
<p>A TV or projector with a browser, a laptop for the GM, a phone per player and the same Wi-Fi. A soundbar on the laptop makes the boss intros land.</p>
<p>Rulesets are chosen per campaign: a crawler-style skill system, 5e, 5.5 or PF2e-style. A campaign stays locked to its ruleset.</p>
</div>
</div></section>
''')

# ---------------------------------------------------------------- demo
page('demo.html', 'Demo', 'Watch The System run a real adventure.', head('Demo', 'See how The System connects the GM desk, the shared TV and each player’s phone.') + f'''
<section class="band" style="padding-top:20px"><div class="wrap">
<h2 id="trailer">CrawlOnTV trailer</h2>
<video controls playsinline preload="metadata" poster="video/trailer_poster.webp" src="video/trailer.mp4" aria-label="CrawlOnTV product trailer"></video>
<p class="cap"><a href="video/trailer_vertical.mp4">Watch the vertical cut</a></p>
<h2>Hotel Abyss walkthrough</h2>
{VIDEO}
</div></section>
<section class="band alt"><div class="wrap two">
<div>
<h2>Try it yourself</h2>
<p>A hosted demo you can open with one click comes with the public beta. Until then, run it on your own machine:</p>
<ol class="steps">
<li><i>1</i><b>Get the code.</b> Download it from GitHub and start it with Node 22 (instructions in the README).</li>
<li><i>2</i><b>Open the GM desk</b> on your laptop and click <i>Load Hotel Abyss</i> on the empty desk (or Settings → Campaign &amp; backup → Ready adventures).</li>
<li><i>3</i><b>Pair the TV.</b> Open the TV address in the TV's browser and type the code the desk shows.</li>
<li><i>4</i><b>Phones join</b> by scanning the QR on the TV. Pre-made crawlers: Sir Reginald Bonk, Princess Kneecap, Gary, Destroyer of Weekends and Toast Malone.</li>
<li><i>5</i><b>Prep → Play as director.</b> The System reads the first page. Turn the page when the table is ready.</li>
</ol>
</div>
<div>
<h3>What you see in the video</h3>
<div class="scroll"><table>
<thead><tr><th>Time</th><th>Moment</th></tr></thead>
<tbody>
<tr><td class="n">0:04</td><td>Run a scene and the TV shows the place</td></tr>
<tr><td class="n">0:11</td><td>NPCs step onto the TV with one click</td></tr>
<tr><td class="n">0:17</td><td>Every player has their crawler on the phone</td></tr>
<tr><td class="n">0:25</td><td>A fight: mobs, the audience chat, the round phases</td></tr>
<tr><td class="n">0:36</td><td>Only the actions that make sense light up on the phone</td></tr>
<tr><td class="n">0:42</td><td>A chase on the TV, leg by leg</td></tr>
<tr><td class="n">0:53</td><td>Boss intro and the boss arena</td></tr>
<tr><td class="n">1:05</td><td>Loot box and achievements on the TV and the phone</td></tr>
</tbody></table></div>
</div>
</div></section>
''', schema={'@type': 'VideoObject', 'name': 'CrawlOnTV table demo', 'description': 'See the GM reveal a scene on the shared TV while players roll and collect rewards on their phones.',
             'thumbnailUrl': DOMAIN + '/video/trailer_poster.webp', 'contentUrl': DOMAIN + '/video/trailer.mp4', 'uploadDate': '2026-11-30T00:00:00Z'})

# ---------------------------------------------------------------- start
page('start.html', 'Start a table', 'Start a table in one click: no account, no password.', head('Start a table', 'One click, no account, no password. Your table link is your key.') + f'''
<section class="band" style="padding-top:20px"><div class="wrap two">
<ol class="steps">
<li><i>1</i><b>Start a table.</b> On the laptop you will run the game from, press Start a table. Your GM desk opens. Save the GM link it shows you (e-mail it to yourself): it is the only key to your table.</li>
<li><i>2</i><b>Put the TV on.</b> In the TV's browser open the site's <b>/tv</b> and type the 4-digit code from the desk. The TV goes on air.</li>
<li><i>3</i><b>Players join.</b> They scan the QR on the TV with their phones. No app, no account.</li>
<li><i>4</i><b>Load an adventure.</b> Prep → pick Check-In at the Hotel Abyss, or build your own. Play as director turns the pages for you.</li>
<li><i>5</i><b>Keep a copy.</b> Settings → Backups → Auto-save to a folder. Pick your Google Drive or Dropbox folder once; backups go to your cloud every 10 minutes.</li>
</ol>
<div>
<a class="btn" data-start data-live hidden href="start.html">Start a table now</a>
<div class="note" data-soon><h3>Opening soon</h3><p>The public tables open with the beta release. Until then you can run your own copy: it is free and open source.</p><p style="margin:0"><a href="{REPO}/blob/main/docs/PUBLIC_HOSTING.md">Host it yourself</a></p></div>
<h3 style="margin-top:26px">What you need</h3>
<ul class="ticks">
<li>A laptop for the GM (Chrome or Edge for folder backups)</li>
<li>A TV or projector with a browser</li>
<li>A phone per player, all on the same Wi-Fi or mobile data</li>
<li>Dice if you like real ones; digital dice are on the phones</li>
</ul>
<h3 style="margin-top:26px">Good to know</h3>
<ul class="ticks">
<li>Free, no ads, no paywall. Up to 5 new tables per network per day.</li>
<li>A table nobody opens for 90 days is deleted. Your folder backups stay yours.</li>
<li>Lost the link? This browser lists your tables on the start page.</li>
</ul>
</div>
</div></section>
''')

# ---------------------------------------------------------------- adventure
MOBS = [('lobby_slime', 'Lobby Slime', 'Pink welcome jelly with keycards, menus and one shoe.'), ('luggage_snapper', 'Luggage Snapper', 'Unclaimed bag. Bites, hops, over the weight limit.'),
        ('velvet_rope_serpent', 'Velvet Rope Serpent', 'Decides who gets in. Spoiler: not you.'), ('doorman_brute', 'Doorman Brute', 'Three metres of muscle, one small suit, a clipboard.'),
        ('drain_gremlin', 'Drain Gremlin', 'If something shiny goes missing, this is why.'), ('gnashrat', 'Gnashrat', 'Dog-sized, wearing human dentures. Nobody knows whose.'),
        ('grease_trap_ooze', 'Grease Trap Ooze', 'Ninety years of fryer oil, finally awake.'), ('skeleton_bellhop', 'Bones the Bellhop', 'Two hundred years on shift. Not a single tip.'),
        ('loot_mimic', 'Loot Box Mimic', 'It glows, it whispers your name, it has teeth.')]
mob_cards = ''.join(f'<div class="mcard"><img loading="lazy" src="img/mobs/{i}.webp" alt="{n}"><div><b>{n}</b><span>{d}</span></div></div>' for i, n, d in MOBS)
page('adventure.html', 'Starter adventure', 'Pick up the Hotel Abyss starter adventure for an in-person crawler game night.',
     head('Starter adventure', 'Four ready characters check in at a hotel with a missing penthouse key.') +
     '<section class="band"><div class="wrap"><a href="adventures/hotel-abyss.html">Explore Check-In at the Hotel Abyss</a></div></section>')
page('adventures/hotel-abyss.html', 'Hotel Abyss', 'Starter adventure: Check-In at the Hotel Abyss, a one-shot in two parts (part 1 is a 75-minute demo).', f'''
<header class="band"><div class="wrap">
<h1>Check-In at the Hotel Abyss</h1>
<video controls playsinline preload="metadata" poster="video/hotel_abyss_intro_poster.webp" src="video/hotel_abyss_intro.mp4" aria-label="Hotel Abyss intro: locations, monsters and bosses with their System lines" style="margin:6px 0 26px"></video>
<div class="adv">
<div><figure class="poster" style="margin:0"><img src="img/regent_burbleton.webp" alt="Regent Burbleton the Ninth, a frog king on a throne in a flooded drain"><figcaption><span class="sys">"All rise for His Damp Majesty. Please address him as Your Moistness."</span></figcaption></figure></div>
<div>
<p class="lede">A four-hour one-shot for 3 to 5 brand-new crawlers, with four pre-made characters ready on the phones: Sir Reginald Bonk, Princess Kneecap, Toast Malone and Gary, Destroyer of Weekends. Nobody needs to prepare: Director mode reads every page aloud in the System's voice, lists the tasks and the goal, and the GM turns the page.</p>
<div class="meta"><span>4 hours</span><span>9 scenes</span><span>3–5 players</span><span>Level 1</span><span>Crawler ruleset</span><span>4 pre-made crawlers</span><span>Fully voiced</span></div>
</div></div>
</div></header>
<section class="band alt"><div class="wrap two">
<div>
<h2>The story</h2>
<p>The crawlers wake in the Lobby of the Grand Descent, a rotten five-star hotel that is also a dungeon level. The only way down is the service elevator in the penthouse, and only the Penthouse Key calls it. A Drain Gremlin steals the Master Keycard in the first minutes. Down in Drain Nine, a frog king wears the Penthouse Key on his crown. Up in the penthouse, Porter Grim has never let a guest leave.</p>
<p>Every scene can be talked, sneaked or fought through. Clue ladders reward high rolls with extra hints, and a skeleton bellhop who has never been tipped knows the final boss's weak spot.</p>
</div>
<ol class="acts">
<li><b>Check-In · Welcome Jelly · The Velvet Rope</b><span>A concierge who explains everything and helps with nothing, slime at the front desk, a rope that decides who gets in.</span></li>
<li><b>Lost Luggage · Drain Nine · His Damp Majesty</b><span>A chase through the luggage carousels, rats in dentures, and Regent Burbleton the Ninth.</span></li>
<li><b>Bones the Bellhop · Late Checkout · Checkout</b><span>A short rest, a tip that changes everything, and Porter Grim in the penthouse.</span></li>
</ol>
</div></section>
<section class="band"><div class="wrap">
<h2>Who you will meet</h2>
<div class="grid-boss">
<div class="bcard"><img loading="lazy" src="img/boss/regent_burbleton.webp" alt="Regent Burbleton the Ninth"><div><b>Regent Burbleton the Ninth</b><i>Sovereign of Drain Nine, Long May He Leak</i><span>Bow before he speaks and he skips his first attack.</span></div></div>
<div class="bcard"><img loading="lazy" src="img/boss/porter_grim.webp" alt="Porter Grim"><div><b>Porter Grim</b><i>Employee of the Month, Every Month, Forever</i><span>Three phases. His suitcases jump off and fight on their own.</span></div></div>
</div>
<div class="grid-mobs">{mob_cards}</div>
<p class="cap" style="margin-top:16px">All monsters, bosses and art in the starter pack are original homebrew made for this project. More in <a href="monsters.html">Monsters</a>.</p>
</div></section>
''')

# ---------------------------------------------------------------- monsters
B = json.loads((HERE / 'bestiary.json').read_text(encoding='utf-8'))
STARTER = HERE.parent / 'packs' / 'starter'
details = {}
entries = []
for category in ('monsters', 'bosses'):
    curated = {row['id']: row for row in B[category]}
    for row in json.loads((STARTER / f'{category}.json').read_text()):
        ident = row['id']
        details[ident] = row
        if ident not in curated:
            curated[ident] = {'id': ident, 'name': row['name'], 'title': row.get('title', ''),
                              'floor': row['floor'], 'hp': row['hpSlots'], 'group': row['group'], 'intro': row['intro']}
    B[category] = list(curated.values())
    entries.extend(B[category])

def monster_art(ident):
    return APP + '/pack/images/' + details[ident]['image']


def monster_link(entry):
    return f'<a href="monsters/{entry["id"]}.html">{escape(entry["name"])}</a>'


for entry in entries:
    ident = entry['id']
    source = details[ident]
    name = escape(entry['name'])
    related = sorted((other for other in entries if other != entry),
                     key=lambda other: (other.get('group') != entry.get('group'), other['floor'] != entry['floor'],
                                        abs(other['floor'] - entry['floor']), other['name']))[:6]
    related_links = ''.join(f'<li>{monster_link(other)}</li>' for other in related)
    audio_file = ident + '_intro.mp3'
    audio = ''
    if (STARTER / 'audio' / audio_file).is_file():
        audio = f'<audio controls preload="none" aria-label="System introduction for {name}" src="{APP}/pack/audio/{audio_file}"></audio>'
    else:
        audio = '''<button hidden type="button" class="btn" id="read-intro">Read intro aloud</button>
<script>{const b=document.getElementById('read-intro');if('speechSynthesis' in window){b.hidden=false;b.onclick=()=>{
speechSynthesis.cancel();const line=new SpeechSynthesisUtterance(document.getElementById('intro').textContent);
line.lang='en';speechSynthesis.speak(line);};}}</script>'''
    credit = ''
    if source.get('origin') == 'srd51_dcc':
        credit = '<p>Adapted from the System Reference Document 5.1 by Wizards of the Coast LLC, under <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>. Statistics converted for crawler play.</p>'
    stats = f'Floor {entry["floor"]} · {entry["hp"]} HP slots'
    if 'phases' in entry:
        stats += ' · ' + escape(' / '.join(entry['phases']))
    page(f'monsters/{ident}.html', entry['name'] + ' encounter', f'{entry["name"]} in the starter pack. {stats}. Meet the creature and hear its introduction.',
         head(name, escape(entry['title'])) + f'''<section class="band"><div class="wrap two">
<div><img class="shot" src="{monster_art(ident)}" alt="{name}"></div><div><h2>At the table</h2><p>{stats}</p>
<blockquote id="intro">{escape(entry["intro"])}</blockquote>{audio}{credit}
<p><a class="btn" data-start href="start.html">Use it at your table</a></p>
<h2>Related encounters</h2><ul>{related_links}</ul><a href="monsters.html">All monsters and bosses</a></div></div></section>''')

boss_cards = ''.join(f'<div class="bcard"><img loading="lazy" src="img/boss/{b["id"]}.webp" alt="{escape(b["name"])}"><div><b>{monster_link(b)}</b><i>{escape(b["title"])} · Floor {b["floor"]} · {b["hp"]} HP slots · {len(b["phases"])} phases</i><span>{escape(b["intro"])}</span></div></div>' for b in B['bosses'])
groups = sorted({m['group'] for m in B['monsters'] if m['group']})
mon_cards = ''.join(f'<div class="mcard" data-g="{escape(m["group"])}"><img loading="lazy" src="{monster_art(m["id"])}" alt="{escape(m["name"])}"><div><b>{monster_link(m)}</b><i>{escape(m["group"].capitalize())} · Floor {m["floor"]} · {m["hp"]} HP slots</i><span>{escape(m["intro"])}</span></div></div>' for m in B['monsters'])
filters = '<button type="button" aria-pressed="true" data-f="">All</button>' + ''.join(f'<button type="button" aria-pressed="false" data-f="{escape(g)}">{escape(g.capitalize())}</button>' for g in groups)
page('monsters.html', 'Monsters', 'Browse starter monsters, bosses and converted SRD creatures by encounter.', head('Monsters', f'{len(B["monsters"])} monsters and {len(B["bosses"])} bosses from the starter pack, including adapted SRD creatures. Every one has art and an intro the System reads when it appears.') + f'''
<section class="band" style="padding-top:20px"><div class="wrap">
<h2>Bosses</h2>
<div class="grid-boss">{boss_cards}</div>
<h2>Monsters</h2>
<div class="filters" id="filters">{filters}</div>
<div class="grid-mobs" id="mobs">{mon_cards}</div>
</div></section>
''', '''<script>
{
const f=document.getElementById('filters'),cards=[...document.querySelectorAll('#mobs .mcard')];
f.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;
for(const x of f.querySelectorAll('button'))x.setAttribute('aria-pressed',x===b?'true':'false');
const g=b.dataset.f;for(const c of cards)c.hidden=!!g&&c.dataset.g!==g;});
}
</script>''')

# ---------------------------------------------------------------- guides
G = [
    ('setup', 'Set up the table', f'''
<ol>
<li><b>Start a table</b> on the site. No account: you get your GM desk and a GM link. Copy the link somewhere safe (e-mail it to yourself): it is the only key to your table. This browser also remembers it.</li>
<li>Pick or create a campaign and choose its ruleset: it stays locked to the campaign.</li>
<li><b>TV:</b> open the site's <b>/tv</b> in the TV's browser and type the 4-digit code shown on your desk. The TV joins and goes on air by itself.</li>
<li><b>Add crawlers</b> (<i>Add crawler</i> or <i>Invite a new player</i>). Players scan the QR on the TV; each phone lands on its own crawler.</li>
<li>Connect the laptop to the soundbar (HDMI or cable). All sound and the System voice play from the laptop.</li>
<li><b>Backups:</b> Settings → Backups → <i>Auto-save to a folder</i> (see Backups below).</li>
</ol>
{shot('gm_lobby.webp', 'GM desk party screen with setup steps', 'Party: setup steps, crawlers, invite links and PINs.')}
<div class="tip">Everything scales with the number of crawlers in the campaign. Three or seven players: same desk.</div>'''),
    ('show', 'The Show desk', f'''
<p>Show is your control room. The chips along the top pick what the TV shows next: Lobby, Explore, Fight, Boss, NPC, Map, Loot, Countdown, Big roll, Chase / race, Recap. Crawlers, Sound and Desk open tools without touching the TV.</p>
<p><b>The TV changes only when you press the button.</b> Get a scene ready in the preview, then go live. The live mirror on the right shows what the TV shows right now.</p>
{shot('gm_show.webp', 'Show desk with scene chips and live mirror', 'Show: chips for every kind of TV scene, what is within reach this scene, and the live mirror.')}
<p>Top bar: <b>Hold</b> freezes the TV, <b>Stop</b> <kbd>Esc</kbd> cuts the voice and sound, <b>Dice log</b> lists every roll, <b>Rules</b> searches the rules. <kbd>H</kbd> achievements, <kbd>T</kbd> random tables and the crowd generator, <kbd>D</kbd> Director mode.</p>'''),
    ('prep', 'Prepare an evening', f'''
<ol>
<li>Open <b>Prep</b> and create an evening (or pick one from an adventure). Set the planned length; the scenes add up against it.</li>
<li>Add scenes. Each has a type (explore, talk, fight, boss, chase), a goal, a read-aloud text, checks, an encounter, people and things, and your private notes.</li>
<li>Checks: pick the skill and the DC (the calculator in GM tools helps). Write what happens on a success, near miss and fail. A clue ladder is a success text with rungs: <i>10+ … · 14+ … · 18+ …</i>; you read every rung the roll reached.</li>
<li>Encounters: search monsters in the side panel and add them; hidden mobs can be revealed mid-fight.</li>
<li>During the game, press <b>Run</b> on a scene: the TV shows its place, map or fight at once.</li>
</ol>
{shot('gm_prep.webp', 'Prep tab with the evening, a scene and GM tools', 'Prep: the evening on the left, the scene in the middle, GM tools on the right.')}'''),
    ('adventure', 'Make your own adventure', f'''
<p>An adventure is an evening of scenes plus <b>Director pages</b>. A page is what the GM sees at that moment:</p>
<ul>
<li><b>The System reads</b>: text the System voice speaks. Emotion tags like <i>[sighs]</i> or <i>[whispers]</i> are spoken, never shown.</li>
<li><b>What the crawlers can do</b>: two or three options, and the <b>goal</b>.</li>
<li><b>Only you</b>: the GM's private note (what the NPC knows, the twist).</li>
<li><b>Buttons</b>: put the place or an NPC on the TV, start the fight, send a check, give an item, award an achievement, offer a rest, open a loot box.</li>
<li><b>Turn the page</b>: one next page, or a choice (caught it / it got away).</li>
</ul>
{shot('gm_director.webp', 'Director mode page', 'Director mode: the System reads the page, you click the buttons and turn the page.')}
<p>Start from Hotel Abyss: copy its file, change the texts and monsters, keep the structure. Writing tips: one page = one moment; the System line under 60 words; every page ends with a clear goal; give every scene a way to talk, sneak or fight through.</p>
<div class="tip">Generating an adventure with your own AI is described in <a href="book.html">Play your book</a>.</div>'''),
    ('maps', 'Maps and fog of war', f'''
<ol>
<li>Show → <b>Map</b> → <i>New map</i>. Pick any picture: a battle map, a location picture, anything.</li>
<li>Drag rectangles over the rooms or streets. Those are zones: name them, add a line the TV may show, and your notes.</li>
<li>Put monsters and the crawlers' start positions into zones.</li>
<li>At the table, reveal a zone with one tap and the TV uncovers it. Players move their own figure on the phone's Map tab; you can move it back.</li>
</ol>
{shot('gm_map.webp', 'Map chip on the Show desk', 'Map: start from any picture.')}'''),
    ('combat', 'Combat', f'''
<p>A round runs in phases, shown on the TV and the phones: <b>Mobs choose → React → Hits land → Crawlers strike → Clean up</b>.</p>
<ol>
<li>Start the fight from a scene (<i>Run</i> or <i>Start the fight</i>) or from Show → Fight.</li>
<li><b>Mobs choose:</b> announce the mob attacks; <i>Suggest</i> spreads them over the crawlers in reach.</li>
<li><b>React:</b> targeted crawlers evade on the phone. Only possible actions are active; the rest are greyed out with a reason.</li>
<li><b>Hits land</b> one by one, so a single click never wipes a hero.</li>
<li><b>Crawlers strike:</b> players pick a target (it glows) and an attack; each option shows to-hit and damage.</li>
<li>Dice: physical (type what the die shows, then confirm) or digital (rolled on the phone). You can undo the last roll for a few seconds.</li>
</ol>
<img class="shot" loading="lazy" src="img/guide/tv_fight.webp" alt="TV during a fight"><p class="cap">TV: crawlers on the left, mobs on the right, the round phases on top, round status beside the arena.</p>
<p><b>Bosses</b> play an intro, then fight in the same arena with phases that switch by HP. The difficulty bar shows how close the fight is.</p>'''),
    ('loot', 'Loot and achievements', f'''
<ul>
<li>Show → <b>Loot</b>: pick who gets it and the box tier, check the preview, then <i>Go live: loot</i>. The TV reveals the box; the phone shows every item.</li>
<li>The System suggests items that fit each crawler's build and floor budget; reward modes per player (catch-up, standard, ahead) keep the party balanced.</li>
<li>Achievements: press <kbd>H</kbd>. Suggestions that fit the moment come first; type your own title for a quick custom one. The TV and the phone show it with a System line.</li>
<li>Director pages can hand out items, achievements and boxes with one click.</li>
</ul>
{shot('gm_loot.webp', 'Loot chip with box tiers and a preview', 'Loot: who gets it, which box, preview, then Go live.')}'''),
    ('sound', 'Sound', f'''
<ul>
<li>Show → <b>Sound</b>. Choose where audio plays (GM desk or TV), test it, pick speakers (auto, stereo, 5.1).</li>
<li><b>Sound pads:</b> click a lit pad and it fades out in 2 seconds; click a dark one and it starts from the beginning. Each pad can loop or play once; effects can repeat every 1, 2, 3 or 5 minutes.</li>
<li>Background, music and effects are grouped; search by name or tag. <i>Stop all pads</i> silences everything.</li>
<li>Bosses and locations carry their own sounds and start them by themselves.</li>
</ul>
{shot('gm_sound.webp', 'Sound desk with pads and announcement box', 'Sound: pads, speakers, announcement and voice lines.')}'''),
    ('voice', 'The System voice', '''
<ul>
<li><b>Announcement:</b> type a line and the System says it and the TV shows it.</li>
<li><b>Voice lines:</b> render every quip, achievement announcement and boss intro once; the app keeps them, so lines already made are skipped.</li>
<li>Without a voice service the browser voice reads the lines. With an ElevenLabs key the System speaks in the chosen voice. See <a href="voice.html">Voice</a>.</li>
<li>TV language: switch the TV and phones to Czech from the desk; the System speaks Czech lines too.</li>
</ul>'''),
    ('crawlers', 'Crawler counter and the show', f'''
<p>Show → <b>Crawlers</b> keeps the big number of crawlers remaining, events elsewhere in the dungeon (a boss rampage, a stairwell stampede) and the floor collapse countdown. Announce the count and the System reads it on the TV. Everything is optional and can be hidden.</p>
{shot('gm_crawlers.webp', 'Crawlers desk with the remaining count', 'Crawlers: the count, events elsewhere, the floor timer.')}'''),
    ('safety', 'Backups and safety', '''
<ul>
<li><b>Auto-save to a folder:</b> Settings → Backups → <i>Choose a folder</i>. Every 10 minutes while the desk is open, the whole campaign is written as a file into that folder (the newest 20 are kept). Pick your Google Drive, OneDrive or Dropbox folder and the backups reach your cloud by themselves. Works in Chrome and Edge on a computer; after a browser restart one click on <i>Resume auto-save</i> allows it again.</li>
<li>A table nobody opens for 90 days is deleted with everything in it. Your folder backups stay yours: <i>Restore from a file</i> brings a campaign into any table.</li>
<li>A snapshot is taken before every fight and at session end; <i>restore last fight</i> is one click.</li>
<li>Settings → Backups: export the whole campaign as one file, or restore from a file.</li>
<li><b>Hold</b> freezes the TV if something goes wrong; <b>Stop</b> <kbd>Esc</kbd> cuts sound and voice.</li>
<li>Phones reconnect by themselves; a player who reloads lands on the same crawler.</li>
</ul>'''),
]
for key, title, section in G:
    slug = 'map' if key == 'maps' else key
    page(f'guides/{slug}.html', title + ' guide', f'How to use {title.lower()} at a CrawlOnTV table, with steps for the GM.',
         head(title, 'GM desk guide') + f'<section class="band"><div class="wrap">{section}<p><a href="guides.html">All GM guides</a></p></div></section>')

toc = ''.join(f'<a href="guides/{"map" if k == "maps" else k}.html">{t}</a>' for k, t, _ in G)
secs = ''.join(f'<section class="gsec" id="{k}"><h2>{t}</h2>{b}</section>' for k, t, b in G)
page('guides.html', 'Guides', 'How to use the GM desk: setup, prep, adventures, maps, combat, loot, sound and voice.', head('Guides', 'One short guide per part of the GM desk. Screenshots are from the starter adventure.') + f'''
<section class="band" style="padding-top:20px"><div class="wrap guide">
<nav class="toc" aria-label="Guides">{toc}</nav>
<div>{secs}</div>
</div></section>
''')

# ---------------------------------------------------------------- voice
page('voice.html', 'Voice', 'The System voice: free built-in lines, your own voice, or ElevenLabs.', head('The System has a voice', 'Every boss intro, achievement and near miss in the starter pack is pre-recorded and plays for free. You only generate new lines when you add your own content.') + '''
<section class="band" style="padding-top:20px"><div class="wrap two">
<div class="scroll"><table class="stack">
<thead><tr><th>Mode</th><th>Cost</th><th>How</th></tr></thead>
<tbody>
<tr><td data-l="Mode">Built-in lines</td><td data-l="Cost" class="n">Free</td><td data-l="How">The System voice made for this project, pre-recorded for everything in the starter pack</td></tr>
<tr><td data-l="Mode">New lines, free account</td><td data-l="Cost" class="n">Free</td><td data-l="How">The app gives you the exact text; paste it into ElevenLabs on the web, then drop the MP3 back in</td></tr>
<tr><td data-l="Mode">New lines, your API key</td><td data-l="Cost">Your plan</td><td data-l="How">Paste a key once; the app generates only the missing lines</td></tr>
<tr><td data-l="Mode">Your own voice</td><td data-l="Cost" class="n">Free</td><td data-l="How">Record lines yourself, or use your own cloned voice</td></tr>
<tr><td data-l="Mode">No voice</td><td data-l="Cost" class="n">Free</td><td data-l="How">Browser speech, or subtitles only</td></tr>
</tbody></table></div>
<div>
<h3>Emotion tags</h3>
<p>Lines can carry tags such as <i>[sighs]</i>, <i>[whispers]</i>, <i>[laughs]</i> or <i>[devilishly]</i>. The voice performs them; the TV subtitles never show them.</p>
<h3>Never everything twice</h3>
<p>Lines already made are kept. When you add a boss, only its intro and phase lines are new.</p>
</div>
</div></section>
''')

# ---------------------------------------------------------------- book
page('book.html', 'Play your book', 'Turn your favourite LitRPG into a campaign with your own AI.', head('Play your favourite LitRPG', 'Loved Chrysalis, He Who Fights With Monsters, Cradle or Dungeon Crawler Carl and want to live inside the System with your friends? Bring your own notes and let your own AI turn them into a playable pack.') + '''
<section class="band" style="padding-top:20px"><div class="wrap two">
<ol class="steps">
<li><i>1</i><b>Pick a ruleset.</b> Crawler-style skills, 5e or a homebrew one. The campaign stays locked to it.</li>
<li><i>2</i><b>Copy the prompt.</b> The app gives you a ready prompt and examples for your ChatGPT, Claude or Gemini: world, factions, monsters, loot, System humour.</li>
<li><i>3</i><b>Create characters.</b> A second prompt builds the crawlers your friends want to play, with backgrounds, skills and starting gear.</li>
<li><i>4</i><b>Paste and check.</b> The app validates the result, shows a preview and fills in safe defaults for anything missing.</li>
<li><i>5</i><b>Play.</b> Generate a one-shot as Director pages, or run it freely from the GM desk.</li>
</ol>
<div>
<p>Your notes and the pack stay private on your side. Nothing from a book is uploaded to us or shared by the app.</p>
<p>It takes some tuning: the prompts steer the AI towards the right size of encounters, fair loot and short System lines, and the validator catches the rest.</p>
<p class="cap">Book titles are named only to describe the genre. This project is not connected to their authors or publishers. The prompt pack arrives during the beta.</p>
</div>
</div></section>
''')


# ---------------------------------------------------------------- your DCC books
import shutil
(HERE / 'files').mkdir(exist_ok=True)
shutil.copyfile(HERE.parent / 'docs' / 'examples' / 'my-content-template.json', HERE / 'files' / 'my-content-template.json')
DCC_PROMPT = escape("""You convert my game notes into a content file for "The System" (format THE_SYSTEM_CONTENT_V1).
Output ONLY valid JSON, shaped exactly like the template I attach (my-content-template.json). Rules:
- ids: lowercase, a-z 0-9 _ -, start each with my_ (for example my_goblin_chef).
- monster: name, desc, floor, hpSlots (1-999), evade, dr, attacks [{name, toHit, damage like "1d6+2"}].
- boss: like a monster plus phases [{name, text}]; later phases get atHp (HP slots left, descending).
- npc: name, desc. item: name, rarity (common, uncommon, rare, epic, legendary), desc.
- No fields that are not in the template. At most 50 entities per file.
- Write every desc in your own words, short (1-3 sentences). Do not copy sentences from any book.
My notes:
[paste your own notes here]""")
page('dcc.html', 'Dungeon Crawler Carl RPG GM tool (unofficial, free)', 'Run the official Dungeon Crawler Carl RPG in The System with the books you own: a private campaign, step by step.', head('Dungeon Crawler Carl RPG GM tool (unofficial, free)', 'The System has the engine: phases, slot HP, the seven results, loot boxes, achievements, the System voice. The official book content you bring yourself, from the books you own, into your own private campaign.') + f'''
<section class="band" style="padding-top:20px"><div class="wrap two">
<div>
<h2>Why it is not in the app</h2>
<p>The Dungeon Crawler Carl RPG is a commercial game by Renegade Game Studios, made under licence from Matt Dinniman. Its rules text, monsters, stat blocks, adventures, names and art belong to them. Unlike 5e, which has the free SRD under CC BY 4.0, there is no open licence (that I could find) that lets a free app ship this content.</p>
<p>So The System ships three things: the <b>engine</b>, an <b>original crawler-style ruleset</b> and the <b>Hotel Abyss</b> starter adventure, all homebrew. The book stays the book. Buying it pays the people who made the game you want to play.</p>
<p class="cap">This is a fan project, not legal advice. If Renegade publishes a fan content policy or an open licence, this page will follow it.</p>
</div>
<div class="note">
<h3>The one rule</h3>
<p>Book content you type in stays in <b>your</b> campaign, for <b>your</b> table. Do not share it: no public packs, no GitHub, no uploads of the book or its pages. Export files of such a campaign are your private backup.</p>
<p style="margin:0">Before a pack is shared, the app checks it for book names and copied passages and stops if it finds any.</p>
</div>
</div></section>
<section class="band alt"><div class="wrap">
<h2>How to run the Dungeon Crawler Carl RPG at your table with the rulebook you own</h2>
<ol class="steps">
<li><i>1</i><b>Start a table and a campaign.</b> Start a table → Settings → Campaign &amp; backup → New campaign → pick the crawler ruleset. The ruleset is locked to the campaign.</li>
<li><i>2</i><b>Set your backup folder first.</b> Settings → Campaign &amp; backup → Choose backup folder (Chrome or Edge on a computer). Your typing is safe from the first minute.</li>
<li><i>3</i><b>One monster by hand.</b> Library → Monsters → pick the closest homebrew monster → <b>Duplicate and edit</b>. Type HP slots, Evade, DR and attacks from your book; describe it in your own words.</li>
<li><i>4</i><b>Many at once.</b> Download the <a href="files/my-content-template.json" download>template</a>, fill it in (by hand, or with the prompt below in your own AI), then Library → <b>Import ZIP / JSON</b> → choose the file. Up to 50 entries per file; wrong fields are named in the error.</li>
<li><i>5</i><b>The adventure.</b> Prep → New evening → add the book's scenes in your own short words: goal, what is in the room, which encounter. Or write Director pages so the System reads them aloud.</li>
<li><i>6</i><b>Play.</b> Run the scenes, fights and checks as usual. On a phone, Prep and Roll work too.</li>
</ol>
<div class="two"><figure>{shot('gm_prep.webp', 'GM Prep desk showing the evening and its scenes')}<figcaption>In Prep, put your own scene notes in the order you plan to play.</figcaption></figure>
<figure>{shot('gm_director.webp', 'Director view of the starter adventure')}<figcaption>Use Director pages for text you want to present during a scene.</figcaption></figure></div>
<p class="cap">Library → Import also takes a ZIP with pictures (manifest.json plus images/&lt;id&gt;.png). Details in <a href="{REPO}/blob/main/docs/CONTENT_IMPORT.md">CONTENT_IMPORT.md</a>.</p>
</div></section>
<section class="band"><div class="wrap two">
<div>
<h2>Prompt for your own AI</h2>
<p>Paste it into ChatGPT, Claude or Gemini, attach the template and add your own notes. Check the numbers against your book before you import.</p>
</div>
<pre class="prompt" style="white-space:pre-wrap;background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:16px;font-size:14px">{DCC_PROMPT}</pre>
</div></section>
''')

# ---------------------------------------------------------------- share
page('share.html', 'Create and share', 'Keep your content private or share it by link.', head('Create, keep private, or share', 'Every bit of content is a pack: items, monsters, bosses, achievements, loot tables, adventures. Duplicate anything and tweak it, or generate it with your AI.') + '''
<section class="band" style="padding-top:20px"><div class="wrap">
<div class="share">
<div><b>Private</b><p>The default. Your pack lives in your campaign and in your own exports. Nobody else sees it.</p></div>
<div><b>Share by link</b><p>One click exports a pack file you host yourself, for example in your Drive or a GitHub gist. Friends import it from the link.</p></div>
<div><b>Community gallery</b><p>Coming after the beta. Packs listed there are reviewed before they appear.</p></div>
</div>
<div class="note">
<h3>The one rule for sharing</h3>
<p>Share only content you made yourself, or content under an open licence such as the 5e SRD. Text, names, stat blocks and adventures from published books, including the official Dungeon Crawler Carl RPG books, stay private. Before a pack is shared, the app checks it for known names and copied passages from official books and stops it if it finds them.</p>
<p style="margin:0">Found something that shouldn't be shared? Report it on GitHub and it will be taken down.</p>
</div>
</div></section>
''')

page('in-person.html', 'Run your RPG on a TV', 'Set up an in-person RPG game night with one TV for the dungeon, a laptop for the GM and character sheets on phones.',
     head('Run your RPG on a TV', 'In-person game nights without a virtual tabletop.') + f'''<section class="band"><div class="wrap">
<h2>Set up before the players arrive</h2><ol>
<li>Open <a href="start.html">Start a table</a> on the GM laptop and save its private link.</li>
<li>Open the TV view on the shared display and pair it with the desk code. Keep GM notes on the laptop.</li>
<li>Give each player their phone link. Choose a crawler, then roll physical dice or tap the sheet.</li>
</ol>{shot('tv_explore.webp', 'A dungeon location projected on the shared TV')}
<p>Load <a href="adventures/hotel-abyss.html">Hotel Abyss</a> for a ready evening, or prepare encounters with the <a href="dcc.html">private rulebook guide</a>.</p>
<p><a href="compare.html">Compare tools for your table</a></p></div></section>''')

page('compare.html', 'Dungeon Crawler Carl RPG tools compared', 'Compare CrawlOnTV, official virtual tabletop modules, CrawlerForge and crawlers.cc for a CarlRPG campaign.',
     head('Which Dungeon Crawler Carl RPG tool fits your table?', 'Choose around where everyone plays and which materials you already own.') + '''<section class="band"><div class="wrap">
<h2>For a group around one TV</h2><p>CrawlOnTV puts the show on the TV, private notes on the GM laptop and character sheets on phones. Start a table without accounts. Hotel Abyss comes ready with maps, encounters and art. The free, open-source engine also supports 5e.</p>
<h2>For official books inside a virtual tabletop</h2><p>Renegade lists Roll20, Fantasy Grounds, Alchemy and Foundry VTT for its virtual tabletop editions. Check the publisher’s updates for availability on your platform. A group can use its purchased module for reference and CrawlOnTV to present an encounter in the room.</p>
<p><a href="https://www.backerkit.com/c/projects/renegade-game-studios/dungeon-crawler-carl-rpg-unstoppable/updates/42856">Publisher platform announcement</a> · <a href="https://www.backerkit.com/c/projects/renegade-game-studios/dungeon-crawler-carl-rpg-unstoppable/updates/42331">Module contents</a></p>
<h2>For building crawlers and encounters</h2><p>CrawlerForge offers a browser VTT with character creation, battle maps, tokens, fog of war, floor building and party messaging. Its free tier has optional subscription extras.</p><p><a href="https://alternativeto.net/software/crawlerforge/about/">CrawlerForge feature listing</a></p>
<h2>For generating and revealing floors</h2><p>crawlers.cc supports floor generation, tile-by-tile reveals, a shared live map and tracking loot or achievements. Players join by code. The GM registers and requests access.</p><p><a href="https://crawlers.cc/">crawlers.cc</a></p>
<p><a href="dcc.html">Run a private campaign with your rulebook</a> · <a href="in-person.html">Set up a shared TV</a></p></div></section>''')

# ---------------------------------------------------------------- faq
FAQ = [
    ('Is there an app for the Dungeon Crawler Carl RPG?', 'CrawlOnTV is a free, unofficial GM companion. See <a href="dcc.html">how to run your campaign with the rulebook you own</a>.'),
    ('Can I play the Dungeon Crawler Carl RPG on a TV?', 'Yes. Pair the TV to the GM desk and reveal encounters on the shared screen. See the <a href="in-person.html">in-person setup</a>.'),
    ('Can players use free CarlRPG character sheets on phones?', 'Each player opens a personal link to track their crawler and roll. Consult your own rulebook for official game content.'),
    ('Is it really free?', 'Yes. Open source, no accounts, no ads, no paywall. If it makes your table happier, you can buy me a coffee. That is the whole business model.'),
    ('Is this official?', 'No. The System is an unofficial fan-made tool. It is not affiliated with or endorsed by Matt Dinniman, Renegade Game Studios, Wizards of the Coast or any author or publisher. It ships no book content.'),
    ('Do I need the Dungeon Crawler Carl RPG books?', 'Not for the starter adventure: it uses its own homebrew content. To run the official game, type the content of the books you own into your own private campaign: <a href="dcc.html">step by step</a>.'),
    ('Why is the official DCC content not included?', 'It belongs to Renegade Game Studios and Matt Dinniman, and there is no open licence for it like the 5e SRD. The System ships the engine and homebrew content; you bring the book. <a href="dcc.html">How to add it privately</a>.'),
    ('Physical or digital dice?', 'Both. Players roll real dice and type what the die shows (bonuses are added, then they confirm), or roll digital dice on the phone. Each player can choose.'),
    ('What do I need at the table?', 'A TV or projector with a browser, a phone per player and the same Wi-Fi. The GM desk runs best on a laptop or tablet; on a phone you get Prep, Show, quick checks (Roll) and Party, with the rest under More. A soundbar on the device that plays the sound helps a lot.'),
    ('Can we play online?', 'Not yet. The System is built for in-person tables first. Online play is on the list.'),
    ('Does it work for D&amp;D 5e?', 'Yes, with 5e rules per campaign and SRD monsters. 5e support is newer and less tested than the crawler ruleset.'),
    ('Do players need an account?', 'No. Start a table and you get a GM link: that link is your key. No e-mail, no password. Players and the TV need no account either.'),
    ('Where is my data?', 'Your table lives on the hosting server so phones and the TV stay in sync. A table nobody opens for 90 days is deleted. Keep your own copy with Auto-save to a folder (pick your Google Drive or Dropbox folder) or Export campaign. Or host your own copy.'),
    ('How do I save my campaign?', 'It saves itself: every change is kept on the table server. For a copy of your own, open Settings (gear icon) → Campaign & backup → Choose backup folder once and pick a Google Drive, OneDrive or Dropbox folder (Chrome or Edge on a computer): a backup lands there every 10 minutes. On a phone or Safari use Export campaign instead. Restore from a file brings any backup back.'),
    ('I lost my GM link.', 'If this browser opened the table before, the start page lists it under Your tables. Otherwise start a new table and use Restore from a file with your latest folder backup.'),
    ('Is the AI running the game?', 'Only if you want it to. Director mode reads prepared pages aloud. Rolls, rewards and rulings stay with the GM. AI is used for preparing content, with your own AI account.'),
    ('It is a beta. What could break?', 'Plenty. Export before a big session and report bugs ' + BUGS_WHERE + ' with what you clicked.'),
]
page('faq.html', 'FAQ', 'Frequently asked questions about The System.', head('FAQ', 'Still missing something? Ask on GitHub.') + '<section class="band" style="padding-top:20px"><div class="wrap" style="max-width:860px">' +
     ''.join(f'<details><summary><h3 style="display:inline">{q}</h3></summary><p>{a}</p></details>' for q, a in FAQ) + '</div></section>\n',
     schema={'@type': 'FAQPage', 'mainEntity': [
         {'@type': 'Question', 'name': unescape(q), 'acceptedAnswer': {'@type': 'Answer', 'text': unescape(re.sub('<[^>]+>', '', a))}}
         for q, a in FAQ]})

# ---------------------------------------------------------------- about
page('privacy.html', 'Privacy', 'What The System stores, where, and for how long.', head('Privacy', 'Short version: no accounts, no tracking, no ads. Your table is yours.') + '''
<section class="band"><div class="wrap prose">
<h2>What is stored</h2>
<ul>
<li><b>Your table.</b> Campaign, crawlers, notes and uploads live on our host (Cloudflare) so the TV and the phones can share them. Only people with the table link can open it. A table nobody opens for 90 days is deleted.</li>
<li><b>One cookie.</b> It remembers which table this browser belongs to. No tracking cookies, no ads.</li>
<li><b>Anonymous usage numbers.</b> To know whether the tool is used, each table reports per evening only: the date, how many minutes it was open, how many crawlers and TVs joined and how many fights started; plus daily counts of new tables. No IP address, no table link, no names. This website counts page visits with Cloudflare Web Analytics, which uses no cookies.</li>
<li><b>Your browser.</b> The GM key and small settings (dice mode, language, tours seen) stay in the browser's local storage.</li>
<li><b>Ratings.</b> If you rate an adventure part, we keep the stars, your optional message, the number of crawlers and the language. No names, no table link.</li>
<li><b>Abuse protection.</b> Your IP address is used for a few seconds to rate-limit table creation and ratings. Rate counters expire within a day.</li>
</ul>
<h2>What is never stored</h2>
<p>No email, no password, no payment data, no real names (unless you type them into your own table).</p>
<h2>Voice</h2>
<p>The built-in System voice plays recorded files. If a GM connects their own ElevenLabs key, new lines are sent to ElevenLabs to be spoken; that is the GM's own account.</p>
<h2>Your rights</h2>
<p>Export or delete your campaign from the GM desk (Settings → Campaign &amp; backup) at any time. Questions or a deletion request: <a href="__BUGS__">our Discord</a>.</p>
</div></section>
''')

page('about.html', 'About', 'Who made The System and why it is free.', head('Why I give it away', 'I\'m David, a Game Master from Olomouc, Czech Republic, with a passion for board games, tabletop RPGs and anything with a good system behind it.') + '''
<section class="band" style="padding-top:20px"><div class="wrap two">
<div>
<p>I built The System for my own table: I wanted the World Dungeon to feel like a TV show without me reading walls of text. Once it worked, keeping it to myself felt wrong. Good tools should serve the people who play.</p>
<p>So it is free and open source. If you want to help, <a href="__BUGS__">report bugs</a>, share homebrew you made yourself, or <a href="__KOFI__">buy me a coffee</a>.</p>
<figure class="crawler-card" aria-label="Crawler David, the maintainer">
<div class="cc-photo"><img src="img/david.webp" alt="Crawler David with a coffee" width="480" height="480" loading="lazy" onerror="this.parentNode.classList.add('none');this.remove()"><span class="cc-glitch" aria-hidden="true"></span></div>
<svg class="cc-doodle" viewBox="0 0 200 200" aria-hidden="true"><path d="M20 160 q30-60 60-20 t60-30 t40-60" /><path d="M150 30 l12 12 m0-12 l-12 12" /><circle cx="40" cy="40" r="14"/><path d="M33 40 h14 M40 33 v14"/></svg>
<div class="cc-toast" aria-hidden="true"><b>Achievement unlocked</b><span>Gave the whole thing away for free</span></div>
<div class="cc-views" aria-hidden="true">● LIVE · <span>1,337</span> viewers</div>
<figcaption><b>Crawler David</b><span>Crawler #0001 · Game Master · Coffee level: critical</span></figcaption>
</figure>
</div>
<div>
<h3>What it took so far</h3>
<div class="scroll"><table>
<thead><tr><th>Item</th><th>What</th><th style="text-align:right">Cost</th></tr></thead>
<tbody>
<tr><td>Code</td><td>Claude and ChatGPT working side by side</td><td class="n" style="text-align:right">≈ $95</td></tr>
<tr><td>Voice</td><td>ElevenLabs plan and many takes</td><td class="n" style="text-align:right">≈ $24</td></tr>
<tr><td>Domain</td><td>A name you can actually find</td><td class="n" style="text-align:right">≈ $24</td></tr>
<tr><td>Sounds and art</td><td>Free-to-use sound library, AI-generated monsters and places</td><td class="n" style="text-align:right">$0</td></tr>
<tr><td>Time</td><td>Evenings and weekends: design, home playtests, recording, picking sounds</td><td class="n" style="text-align:right">≈ 130 h</td></tr>
<tr><th>Total</th><td>Money spent, plus the hours</td><th class="n" style="text-align:right">≈ $143</th></tr>
</tbody></table></div>
<p class="cap">Converted from Czech crowns from 3,000 CZK at about 21 CZK per dollar (November 2026).</p>
</div>
</div></section>
''')
ET.register_namespace('', NS)
sitemap = ET.Element(f'{{{NS}}}urlset')
for url, modified in sorted(page_dates.items()):
    entry = ET.SubElement(sitemap, 'url')
    ET.SubElement(entry, 'loc').text = url
    ET.SubElement(entry, 'lastmod').text = modified
ET.indent(sitemap)
ET.ElementTree(sitemap).write(SITEMAP, encoding='utf-8', xml_declaration=True)
(HERE / 'robots.txt').write_text(f'User-agent: *\nAllow: /\nSitemap: {DOMAIN}/sitemap.xml\n')
print(f'built {len(page_dates)} pages')
