"""Validate a Mac-only retry before reusing sealed outputs from a full build."""
import datetime
import json
import os
import re
import subprocess
import sys


def require(condition, detail):
    if not condition:
        raise SystemExit(detail)


def api(path):
    endpoint = 'repos/' + os.environ['GITHUB_REPOSITORY'] + '/' + path
    return json.loads(subprocess.check_output(['gh', 'api', endpoint], timeout=45))


def validate(releasing):
    run = os.environ['SOURCE_RUN']
    require(re.fullmatch(r'[1-9][0-9]{0,15}', run), 'Invalid source run')
    require(os.environ['GITHUB_REF'] == 'refs/heads/main', 'Retry on main only')
    resource = 'actions/runs/' + run
    source = api(resource)
    require(source['path'] == '.github/workflows/huli-build.yml'
            and source['head_branch'] == 'main' and source['event'] == 'workflow_dispatch'
            and source['run_number'] < int(os.environ['GITHUB_RUN_NUMBER']),
            'Expected an earlier manual release from main')
    diff = api('compare/' + source['head_sha'] + '...' + os.environ['GITHUB_SHA'])
    allowed = {'.github/workflows/huli-build.yml', 'tools/isolation/platform-mac.sh',
               'tools/huli/retry-mac.py'}
    require(diff['status'] in ('ahead', 'identical')
            and all(f['filename'] in allowed and f['status'] in ('added', 'modified')
                    for f in diff['files']), 'Changes outside the Mac packaging fix')
    jobs = {job['name']: job['conclusion'] for job in api(resource + '/jobs')['jobs']}
    require(jobs.get('macOS arm64') == 'failure', 'Only a failed Mac build may be retried')
    number = source['run_number']
    when = datetime.datetime.fromisoformat(source['created_at'])
    version = f'0.{when:%Y%m%d}.{number}'
    releases = api('releases?per_page=20')
    for release in releases:
        tag = re.fullmatch(r'v0\.\d{8}\.(\d+)', release['tag_name'])
        require(not tag or int(tag[1]) < number, 'A same or newer release exists')
    if releasing:
        require(source['conclusion'] == 'failure'
                and all(jobs.get(job) == 'success' for job in
                        ['Windows x64', 'Linux x64', 'Huli Cloud', 'iOS', 'Android']),
                'Wait for all other platforms to finish successfully')
        files = {item['name'] for item in api(resource + '/artifacts')['artifacts']
                 if not item['expired']}
        expected = {'huli-windows-latest', 'huli-ubuntu-24.04', 'huli-cloud', 'huli-android'}
        require(expected <= files <= expected | {'huli-ios'}, 'Missing or unexpected artifacts')
        require(os.environ['VERSION'] == version, 'Release version mismatch')
    else:
        with open(os.environ['GITHUB_OUTPUT'], 'a') as out:
            print('version=' + version, file=out)
            print('number=' + str(number), file=out)
    print('Verified Mac retry for ' + version)


if __name__ == '__main__':
    validate('--release' in sys.argv)
