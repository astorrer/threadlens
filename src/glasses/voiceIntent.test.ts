import { describe, expect, it } from 'vitest'
import { projectFromWords } from './voiceIntent'

describe('projectFromWords', () => {
  const projects = [{ id: '1', title: 'web-app' }, { id: '2', title: 'Shop admin' }, { id: '3', title: 'shop' }, { id: '4', title: 'Photo Garden' }, { id: '5', title: 'tests' }, { id: '6', title: 'a' }, { id: '7', title: 'Next.js' }]

  it.each([
    ['In Web app, add dark mode.', '1', 'add dark mode.'],
    ['New task in web-app: add dark mode', '1', 'add dark mode'],
    ['For the Webapp project, fix the icon', '1', 'fix the icon'],
    ['In Shop admin, pin threads from the menu', '2', 'pin threads from the menu'],
    ['In Shop, update the README', '3', 'update the README'],
    ['On photo garden, add a new album', '4', 'add a new album'],
    ['In shop, admin page is broken', '3', 'admin page is broken'],
    ['In project photo garden add a new album', '4', 'add a new album'],
    ['In the tests project, fix the flaky one', '5', 'fix the flaky one'],
    ['In next.js, update the router', '7', 'update the router'],
    ['In shop — update the README', '3', 'update the README'],
    ['In shop, project roadmap is late', '3', 'project roadmap is late'],
    ['In shop project, roadmap is late', '3', 'roadmap is late'],
    ['In Next.js, fix', '7', 'fix'],
  ])('%s', (said, id, rest) => {
    expect(projectFromWords(said, projects)).toEqual({ project: projects.find(p => p.id === id), rest })
  })

  it('reads names with accents or in other scripts whole', () => {
    const more = [{ id: 'cafe', title: 'Café' }, { id: 'ja', title: '日本' }, { id: 'resume', title: 'Résumé site' }]
    expect(projectFromWords('In café, fix the menu', more)).toEqual({ project: more[0], rest: 'fix the menu' })
    expect(projectFromWords('In cafe: fix the menu', more)).toEqual({ project: more[0], rest: 'fix the menu' })
    expect(projectFromWords('In 日本, fix the build', more)).toEqual({ project: more[1], rest: 'fix the build' })
    expect(projectFromWords('In resume site, add a photo', more)).toEqual({ project: more[2], rest: 'add a photo' })
  })

  it('leaves the words alone when no project is named first', () => {
    expect(projectFromWords('Add dark mode in web app', projects)).toBeNull()
    expect(projectFromWords('In the kitchen, make tea', projects)).toBeNull()
    expect(projectFromWords('In web app', projects)).toBeNull() // nothing left to ask
  })

  it('names projects whose title starts with "Project" or "The"', () => {
    const more = [{ id: 'x', title: 'Project X' }, { id: 'tt', title: 'The Tests' }, { id: 'bob', title: "Bob's site" }, { id: 'x1', title: 'x' }]
    expect(projectFromWords('In project X, fix the login', more)).toEqual({ project: more[0], rest: 'fix the login' })
    expect(projectFromWords('In the tests project, fix it', more)).toEqual({ project: more[1], rest: 'fix it' })
    expect(projectFromWords('In the tests, fix it', more)).toEqual({ project: more[1], rest: 'fix it' })
    expect(projectFromWords("In Bob's site, fix the form", more)).toEqual({ project: more[2], rest: 'fix the form' })
    expect(projectFromWords('In the meantime, call mom', more)).toBeNull()
  })

  it('leaves ordinary sentences alone', () => {
    expect(projectFromWords('In the meantime, call mom', projects)).toBeNull()
    expect(projectFromWords('In the tests, fix the flaky one', projects)).toBeNull()
    expect(projectFromWords('For tests to pass, fix the mock', projects)).toBeNull()
    expect(projectFromWords('For a new project, scaffold a CLI', projects)).toBeNull()
    expect(projectFromWords('On photo garden add a new album', projects)).toBeNull() // no pause after the name
  })
})
