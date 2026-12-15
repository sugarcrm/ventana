/*
 * Copyright (c) 2017 SugarCRM Inc. Licensed by SugarCRM under the Apache 2.0 license.
 */

const nise = require('nise');

const Api = require('../src/client');

describe('Instantiation', function() {

    beforeEach(function() {
        this.sandbox = sinon.createSandbox();

        this.storage = {
            get() {},
            set() {},
            cut() {},
        };
    });

    it('should default to `/rest/v10` and not be authenticated', function() {

        let api = Api.createInstance();

        expect(api.serverUrl).toEqual('/rest/v10');
        expect(api.isAuthenticated()).toBeFalsy();
    });

    it('should assume to be authenticated if storage has `AuthAccessToken`', function() {

        let getStub = this.sandbox.stub(this.storage, 'get')
            .withArgs('AuthAccessToken').returns('xyz');

        let api = Api.createInstance({
            keyValueStore: this.storage,
        });

        expect(api.isAuthenticated()).toBeTruthy();
        expect(getStub).toHaveBeenCalled();
    });

    it('should throw error when store is invalid', function() {

        const err = 'Failed to initialize Sugar API: key/value store provider is invalid';

        expect(function() {
            Api.createInstance({keyValueStore: {}});
        }).toThrowError(Error, err);

        expect(function() {
            Api.createInstance({keyValueStore: {
                // no get
                set() {},
                cut() {},
            }});
        }).toThrowError(Error, err);

        expect(function() {
            Api.createInstance({keyValueStore: {
                get() {},
                // no set
                cut() {},
            }});
        }).toThrowError(Error, err);

        expect(function() {
            Api.createInstance({keyValueStore: {
                get() {},
                set() {},
                // no cut
            }});
        }).toThrowError(Error, err);

    });

    it('should initialize asynchronously if keyValueStore has initAsync', function() {

        let storage = _.clone(this.storage);
        storage.initAsync = sinon.spy();

        Api.createInstance({keyValueStore: storage});
        expect(storage.initAsync).toHaveBeenCalled();
    });

});

describe('Api client', function() {

    beforeEach(function() {

        this.sandbox = sinon.createSandbox();

        if (window.crosstab) {
            this.crosstabSupport = crosstab.supported;
            crosstab.supported = false;
        }

        this.storage = {
            get() {},
            set() {},
            cut() {},
        };

        this.api = Api.createInstance({
            serverUrl: '/rest/v10',
            keyValueStore: this.storage,
        });

        this.fixtures = require('./fixtures/api.js');
        let metadata = require('./fixtures/metadata.js').metadata;
        this.fixtures.metadata = metadata;
        this.fixtures.fields = metadata.fields;

        this.server = nise.fakeServer.create();

        this.callbacks = {
            success:function(data) {},
            error:function(error) {},
            complete: function() {},
        };

        //Override the normal app sync after refresh
        this.api.setRefreshTokenSuccessCallback(function(c){c();});
    });

    afterEach(function() {
        sinon.restore();
        if (this.callbacks.success.restore) this.callbacks.success.restore();
        if (this.callbacks.error.restore) this.callbacks.error.restore();
        if (this.callbacks.complete.restore) this.callbacks.complete.restore();
        if (this.api.call.restore) this.api.call.restore();
        if ($.ajax.restore) $.ajax.restore();

        if (window.crosstab) {
            crosstab.supported = this.crosstabSupport;
        }

        this.server.restore();
    });

    describe('Security checks', function() {
        beforeEach(() => {
            window.__karma_unsafe__ = true;
        });

        afterEach(() => {
            delete window.__karma_unsafe__;
        });

        it("should throw an error if url contains a Path Traversal attack", function() {
            const stubHttpErrorHandler = sinon.stub(),
                api = Api.createInstance({
                    defaultErrorHandler: stubHttpErrorHandler,
                });
            const url = '/rest/v10/oauth2/token/../../Administration/config';
            expect(() => api.call('create', url, null)).toThrow(new Error("Invalid URL: " + url));
        });
    });

    describe('Fallback Error Handler', function() {

        it('should create instance taking an "on error" fallback http handler', function() {
            var stubHttpErrorHandler = sinon.stub(),
                api = Api.createInstance({
                    defaultErrorHandler: stubHttpErrorHandler,
                });
            expect(api.defaultErrorHandler).toEqual(stubHttpErrorHandler);
        });

        it("should use default fallback http handler", function() {
            var stubHttpErrorHandler = sinon.stub(),
                api = Api.createInstance({
                    defaultErrorHandler: stubHttpErrorHandler,
                });
            var response = {"error": "invalid_grant", "error_description": "some desc"};
            this.server.respondWith(function(xhr) {
                var status = 401,
                    responseText = JSON.stringify(response);
                xhr.respond(status, {"Content-Type": "application/json"}, responseText);
            });

            api.call('create', '/rest/v10/oauth2/token');
            this.server.respond();
            expect(stubHttpErrorHandler).toHaveBeenCalled();
        });

        it("should favor callback.error over the default fallback http handler", function() {
            var stubHttpErrorHandler = sinon.stub(),
                callbackError = sinon.stub(),
                api = Api.createInstance({
                    defaultErrorHandler: stubHttpErrorHandler,
                });
            var response = {"error": "invalid_grant", "error_description": "some desc"};
            this.server.respondWith(function(xhr) {
                var status = 401,
                    responseText = JSON.stringify(response);
                xhr.respond(status, {"Content-Type": "application/json"}, responseText);
            });

            api.call('create', '/rest/v10/oauth2/token', null, {error: callbackError});
            this.server.respond();
            expect(callbackError).toHaveBeenCalled();
            expect(stubHttpErrorHandler).not.toHaveBeenCalled();
        });

        it('request in Queue', function() {

            let requestInQueue = new Api.HttpRequest({});
            this.api.handleExternalLogin(requestInQueue, {}, $.noop);

            let isIn = this.api.isRequestInQueue(requestInQueue);

            expect(isIn).toBeTruthy();
        });

        it('request not in Queue', function() {

            let requestNotInQueue = new Api.HttpRequest({});
            requestNotInQueue.execute();

            let isIn = this.api.isRequestInQueue(requestNotInQueue);

            expect(isIn).toBeFalsy();
        });

    });

    describe('Request Handler', function() {

        it('should make a request with the correct request url', function() {

            let xhr = nise.fakeServer.create();

            this.api.call('read', '/rest/v10/contact', {
                date_modified: '2012-02-08 19:18:25',
            });

            expect(xhr.requests[0].url).toEqual('/rest/v10/contact');
            expect(xhr.requests[0].requestHeaders['If-Modified-Since']).toBeUndefined();

        });

        it('should set the right method on request', function() {
            var spy = sinon.spy($, 'ajax'), args;

            //@arguments: method, URL, options
            this.api.call('update', '/rest/v10/contacts');
            this.server.respond(); //Must respond to prevent hanging requests.

            // Spy was called
            expect(spy).toHaveBeenCalled();

            args = spy.getCall(0).args[0];
            expect(args.type).toEqual("PUT");
            expect(args.headers["If-Modified-Since"]).toBeUndefined();
            spy.restore();
        });

        it('should not set oauth header for auth requests', function() {
            var spy = sinon.spy($, 'ajax'), args;

            this.api.call('create', '/rest/v10/oauth2/token');
            this.server.respond();

            expect(spy).toHaveBeenCalled();
            args = spy.getCall(0).args[0];
            expect(args.headers["OAuth-Token"]).toBeUndefined();
            spy.restore();
        });

        it('should set the right options on request', function() {
            var spy = sinon.spy($, 'ajax'), args;

            //@arguments: method, URL, options
            this.api.call('read', '/rest/v10/contacts', null, null, {async:true});
            this.server.respond(); //Must respond to prevent hanging requests.

            // Spy was called
            expect(spy).toHaveBeenCalled();

            args = spy.getCall(0).args[0];
            expect(args.async).toBeTruthy();
            expect(args.headers["If-Modified-Since"]).toBeUndefined();
            spy.restore();
        });

        it('should handle successful responses', function() {
            var aContact = this.fixtures["rest/v10/contact"].GET.response.records[1],
                uri = "/rest/v10/Contacts/1234",
                result;

            this.server.respondWith("GET", uri,
                [200, {"Content-Type":"application/json"},
                    JSON.stringify(aContact)]);
            result = this.api.call('read', uri, null, null, this.callbacks);
            this.server.respond();

            expect(result.xhr.responseText).toEqual(JSON.stringify(aContact));
        });

        it('should fire error callbacks and return requests objects on error', function() {

            this.server.respondWith("GET", "rest/v10/contacts/123",
                [this.fixtures.responseErrors.fourhundred.code, {"Content-Type":"application/json"},
                    this.fixtures.responseErrors.fourhundred.body]);
            var result = this.api.call('read', 'rest/v10/contacts/123', null, null, this.callbacks);

            this.server.respond(); //tell server to respond to pending async call

            expect(result.xhr.responseText).toEqual(this.fixtures.responseErrors.fourhundred.body);
        });
    });

    describe('URL Builder', function() {
        it('should build resource URLs for resources without ids', function() {
            var url = this.api.buildURL("contacts", "create");
            expect(url).toEqual('/rest/v10/contacts');
        });

        it('should build resource URLs for resources without ids if id exists in attributes', function() {
            var attributes = {id: "1"},
                url = this.api.buildURL("contacts", "create", attributes);

            expect(url).toEqual('/rest/v10/contacts');
        });

        it('should build resource URLs for resources with ID and standard actions', function() {
            var attributes = {id:'1234'},
                url = this.api.buildURL("contacts", "update", attributes);

            expect(url).toEqual('/rest/v10/contacts/1234');
        });

        it('should build resource URLs for resources with standard actions', function() {
            var module = "Contacts",
                action = "",
                attributes = {id:'1234'},
                url = this.api.buildURL(module, action, attributes);

            expect(url).toEqual('/rest/v10/Contacts/1234');
        });

        it('should build resource URLs for resources with custom actions', function() {
            const url = this.api.buildURL("contacts", "customAction", {id:'1234'});

            expect(url).toEqual('/rest/v10/contacts/1234/customAction');
        });

        it('should build resource URLs for resources with link and related id', function() {
            var attributes = {
                    id:'1234',
                    relatedId: '4567',
                },
                url = this.api.buildURL("contacts", "opportunities", attributes);

            expect(url).toEqual('/rest/v10/contacts/1234/opportunities/4567');
        });

        it('should build resource URLs for resources with link and link name', function() {
            var attributes = {
                    id:'1234',
                    link: 'opportunities',
                },
                url = this.api.buildURL("contacts", null, attributes);

            expect(url).toEqual('/rest/v10/contacts/1234/link/opportunities');
        });

        it('should build resource URLs for resources to create links', function() {
            var attributes = {
                    id:'1234',
                    link: true,
                },
                url = this.api.buildURL("contacts", null, attributes);

            expect(url).toEqual('/rest/v10/contacts/1234/link');
        });

        it('should build resource URLs for resources with custom params', function() {
            var params = {
                    "fields": "first_name,last_name",
                    "timestamp": "NOW",
                    "funky_param": "hello world/%",
                },
                attributes = {id:'1234'},
                url = this.api.buildURL("contacts", "update", attributes, params);
            expect(url).toEqual('/rest/v10/contacts/1234?' +
                'fields=first_name%2Clast_name&timestamp=NOW&funky_param=hello%20world%2F%25');
        });

        it('should build resource URLs for fetching a link', function() {
            var params = {max_num: 20},
                attributes = {id:'seed_jim_id', link:'reportees', related: null, relatedId: undefined},
                url = this.api.buildURL("Users", null, attributes, params);
            expect(url).toEqual('/rest/v10/Users/seed_jim_id/link/reportees?max_num=20');
        });

        describe('buildFileURL', function() {
            let fileFieldAttributes = {module: 'Notes', id: 'note_id', field: 'fileField'};
            let attributes = {module: 'Notes', id: 'note_id'};

            it('should build resource URLs', function() {
                let url = this.api.buildFileURL(fileFieldAttributes);
                let options;

                expect(url).toEqual('/rest/v10/Notes/note_id/file/fileField?format=sugar-html-json');

                options = {platform: "base"};
                url = this.api.buildFileURL(fileFieldAttributes, options);
                expect(url).toEqual('/rest/v10/Notes/note_id/file/fileField?format=sugar-html-json&platform=base');

                options = {htmlJsonFormat: false};
                url = this.api.buildFileURL(fileFieldAttributes, options);
                expect(url).toEqual('/rest/v10/Notes/note_id/file/fileField');

                url = this.api.buildFileURL(attributes, options);
                expect(url).toEqual('/rest/v10/Notes/note_id/file');

                options = {platform: 'mobile'};
                url = this.api.buildFileURL(attributes, options);
                expect(url).toEqual('/rest/v10/Notes/note_id/file?platform=mobile');

                options = {htmlJsonFormat: false};
                url = this.api.buildFileURL(attributes, options);
                expect(url).toEqual('/rest/v10/Notes/note_id/file');

                options = {htmlJsonFormat: false, forceDownload: true};
                url = this.api.buildFileURL(attributes, options);
                expect(url).toEqual('/rest/v10/Notes/note_id/file?force_download=1');

                options = {htmlJsonFormat: false, forceDownload: false};
                url = this.api.buildFileURL(attributes, options);
                expect(url).toEqual('/rest/v10/Notes/note_id/file?force_download=0');

                options = {keep: true};
                url = this.api.buildFileURL(attributes, options);
                expect(url).toEqual('/rest/v10/Notes/note_id/file?keep=1');

                //cleanCache url
                options = {cleanCache: true};
                url = this.api.buildFileURL(attributes, options);
                var clock = sinon.useFakeTimers();
                var nextUrl = this.api.buildFileURL(attributes, options);
                expect(url).not.toBe(nextUrl);
                clock.restore();
            });

            it('should never include OAuth tokens in the URL even if passOAuthToken is requested', function() {
                this.sandbox.stub(this.storage, 'get')
                    .withArgs('AuthAccessToken')
                    .returns('this-should-be-secret');

                let url = this.api.buildFileURL(attributes, {passOAuthToken: true});

                expect(url).toEqual('/rest/v10/Notes/note_id/file');

            });

            it('should allow passing download token on URL', function() {

                this.sandbox.stub(this.storage, 'get')
                    .withArgs('DownloadToken').returns('token-to-download');

                let url = this.api.buildFileURL(attributes, {passDownloadToken: true});

                expect(url).toEqual('/rest/v10/Notes/note_id/file?download_token=token-to-download');

            });

            it('should fall back to _platform set on instantiation if no platform arg is passed', function() {
                let api = Api.createInstance({
                    platform: 'my-platform',
                });
                let url = api.buildFileURL(attributes, {});
                expect(url).toEqual('/rest/v10/Notes/note_id/file?platform=my-platform');
            });
        });

        it('should build resource URLs to access the Export API', function() {
            this.server.respondWith("POST", "/rest/v10/Accounts/record_list",
                [200, {"Content-Type":"application/json"},
                    '{"id":"12345-67890-11-12","records":["a","b","c"],"module_name":"Accounts"}']);
            var fileDownloadStub = sinon.stub(this.api, 'fileDownload');
            this.api.exportRecords(
                {
                    'module':'Accounts',
                    'uid':['a','b','c'],
                },
                'fakeEl',
                'fakeCallbacks',
                []
            );

            this.server.respond(); //tell server to respond to pending async call

            expect(fileDownloadStub).toHaveBeenCalled();
            expect(fileDownloadStub.getCall(0).args[0]).toEqual("/rest/v10/Accounts/export/12345-67890-11-12");
            fileDownloadStub.restore();
        });

        it('should build resource URLs for fetching a link with a filter definition', function() {
            var params = {max_num: 20, filter: [{'name': 'Jim'}]},
                attributes = {id:'guidguidguid', link:'contacts', related: null, relatedId: undefined},
                url = this.api.buildURL("Accounts", null, attributes, params);
            expect(url).toEqual('/rest/v10/Accounts/guidguidguid/link/contacts?max_num=20&filter%5B0%5D%5Bname%5D=Jim');
        });

        it('should build resource URL for fetching a collection field', function() {
            let params = {module_list: 'Contacts,Leads,Users', offset: {contacts: 1, users: 2, leads: 2}};
            let attributes = {id: 'foobarbaz', field: 'invitees'};
            let url = this.api.buildURL('Calls', 'collection', attributes, params);

            expect(url).toEqual('/rest/v10/Calls/foobarbaz/collection/invitees?' +
                'module_list=Contacts%2CLeads%2CUsers&offset%5Bcontacts%5D=1&offset%5Busers%5D=2&offset%5Bleads%5D=2');
        });

        it('eliminates null and undefined params from the querystring', function() {
            var params = {bad: null, worse: undefined},
                attributes = {id:'1234'};
            var url = this.api.buildURL('Accounts','read',attributes,params);
            expect(url).toEqual('/rest/v10/Accounts/1234');

        });
    });

    describe("Enum API", function(){
        it("should fetch enum options for a field", function(){
            var spy = sinon.spy(this.callbacks, 'success'),
                apispy = sinon.spy(this.api, 'call'),
                module = "Bugs",
                field ="fixed_in_release",
                options = {"":"","caf2f716-7fed-12fb-8ce7-5138c8999447":"3.14"};

            this.server.respondWith("GET", "/rest/v10/Bugs/enum/fixed_in_release",
                [200, {"Content-Type":"application/json"}, JSON.stringify(options)]);

            var request = this.api.enumOptions(module, field, this.callbacks);
            this.server.respond();

            expect(spy.calledWith(options, request)).toBe(true);
            expect(apispy.getCall(0).args[1]).toContain("Bugs/enum/fixed_in_release");
            spy.restore();
            apispy.restore();
        });
    });

    describe('Collection API', function() {
        it('should fetch collection field records', function() {
            let spy = sinon.spy(this.callbacks, 'success');
            let module = 'Contacts';
            let records = this.fixtures["rest/v10/contact"].GET.response.records;
            let data = {id: 'foobarbaz', field: 'collectionFieldName'};

            this.server.respondWith('GET', '/rest/v10/Contacts/foobarbaz/collection/collectionFieldName',
                [200, {'Content-Type': 'application/json'}, JSON.stringify(records)]);

            this.api.collection(module, data, null, this.callbacks);
            this.server.respond();

            sinon.assert.calledOnce(spy);
            sinon.assert.calledWith(spy, records);
            spy.restore();
        });
    });

    describe('Record CRUD actions', function() {

        it('search a module', function() {
            var spy = sinon.spy(this.callbacks, 'success'),
                modules = "Contacts, Bugs, Leads",
                query = "bob",
                recordOne = this.fixtures["rest/v10/contact"].GET.response.records[1],
                fields = "first_name,last_name";
            this.server.respondWith("GET", /.*\/rest\/v10\/globalsearch\?.*q=bob/,
                [200, {"Content-Type":"application/json"},
                    JSON.stringify(recordOne)]);

            this.api.search(
                {q:query, module_list: modules, fields: fields, max_num:20}, this.callbacks, {useNewApi: true}
            );
            this.server.respond();
            sinon.assert.calledOnce(spy);
            sinon.assert.calledWith(spy, recordOne);
            spy.restore();
        });

        it('should get the count', function() {
            let spy = sinon.spy(this.callbacks, 'success');
            let module = 'Contacts';

            this.server.respondWith(
                'GET',
                '/rest/v10/Contacts/count',
                [200, {'Content-Type': 'application/json'}, '{"record_count": "5"}']
            );

            let request = this.api.count(module, {}, this.callbacks);
            this.server.respond();

            sinon.assert.calledWith(spy, {record_count: '5'}, request);
            spy.restore();
        });

        it('should get a record', function() {
            var spy = sinon.spy(this.callbacks, 'success'),
                attributes = {id:"1234", date_modified: "2012-02-08 19:18:25"},
                recordOne = this.fixtures["rest/v10/contact"].GET.response.records[1];

            this.server.respondWith("GET", "/rest/v10/Contacts/1234",
                [200, {"Content-Type":"application/json"},
                    JSON.stringify(recordOne)]);

            this.api.records("read", "Contacts", attributes, null, this.callbacks);
            this.server.respond();

            expect(spy).toHaveBeenCalled();
            expect(spy.getCall(0).args[0]).toEqual(recordOne);
            expect(this.server.requests[0].requestHeaders["If-Modified-Since"]).toBeUndefined();
            spy.restore();
        });

        it('should create record', function() {
            var spy = sinon.spy(this.callbacks, 'success'),
                module = "Contacts", params = "", req = null,
                attributes = {
                    first_name:"Ronald",
                    last_name:"McDonald",
                    phone_work:"0980987",
                    description:"This dude is cool.",
                },
                postResponse = this.fixtures["rest/v10/contact"].POST.response;

            this.server.respondWith("POST", "/rest/v10/Contacts",
                [200, {"Content-Type":"application/json"},
                    JSON.stringify(postResponse)]);

            this.api.records("create", module, attributes, params, this.callbacks);
            this.server.respond();

            expect(spy).toHaveBeenCalled();
            expect(spy.getCall(0).args[0]).toEqual(postResponse);
            req = this.server.requests[0];
            expect(req.responseText).toMatch(/^\{.guid/);
            expect(req.requestBody).toEqual('{"first_name":"Ronald","last_name":"McDonald",' +
                '"phone_work":"0980987","description":"This dude is cool."}');
            spy.restore();
        });

        it('should get records', function() {
            var spy = sinon.spy(this.callbacks, 'success'),
                module = "Contacts",
                params = "", data = null, req = null, attributes = {},
                records = this.fixtures["rest/v10/contact"].GET.response.records;

            this.server.respondWith("GET", "/rest/v10/Contacts",
                [200, {"Content-Type":"application/json"},
                    JSON.stringify(records)]);

            this.api.records("read", module, attributes, params, this.callbacks);
            this.server.respond();

            expect(spy).toHaveBeenCalled();
            expect(spy.getCall(0).args[0]).toEqual(records);
            req  = this.server.requests[0];
            expect(req.requestBody).toBeNull();
            data = JSON.parse(req.responseText);
            expect(data.length).toEqual(2);
            spy.restore();
        });

        it('should update record', function() {
            let module = 'Contacts';
            let params = '';
            let attributes = {
                id: 1,
                first_name: 'Ronald',
                last_name: 'McDonald',
                phone_work: '1234123',
                description: 'This dude is cool.',
            };
            let stringifiedAttributes = JSON.stringify(attributes);
            let spy = sinon.spy(this.callbacks, 'success');
            let cspy = sinon.spy(this.callbacks, 'complete');

            this.server.respondWith(
                'PUT',
                '/rest/v10/Contacts/1',
                [200, {'Content-Type': 'application/json'}, stringifiedAttributes]
            );

            let request = this.api.records('update', module, attributes, params, this.callbacks);
            this.server.respond();

            sinon.assert.calledWith(spy, attributes, request);
            sinon.assert.calledWith(cspy, request);
            let req = this.server.requests[0];
            expect(req.requestBody).toEqual(stringifiedAttributes);

            spy.restore();
            cspy.restore();
        });

        it('should delete record', function() {
            let spy = sinon.spy(this.callbacks, 'success');
            let module = 'Contacts';
            let params = "";
            let attributes = {id: '1234'};

            this.server.respondWith(
                'DELETE',
                '/rest/v10/Contacts/1234',
                [200, {'Content-Type': 'application/json'}, JSON.stringify(attributes)]
            );

            let request = this.api.records('delete', module, attributes, params, this.callbacks);
            this.server.respond();

            sinon.assert.calledWith(spy, attributes, request);
            expect(spy.getCall(0).args[0]).toEqual(attributes);

            spy.restore();
        });

        it('should favorite record', function() {
            let spy = sinon.spy(this.callbacks, 'success');
            let module = 'Contacts';
            let id = '1234';

            let expectedAttributes = {id: id, my_favorite: true};
            this.server.respondWith(
                'PUT',
                '/rest/v10/Contacts/1234/favorite',
                [200, {'Content-Type': 'application/json'}, JSON.stringify(expectedAttributes)]
            );

            let request = this.api.favorite(module, id, true, this.callbacks);
            this.server.respond();

            sinon.assert.calledWith(spy, expectedAttributes, request);
            spy.restore();
        });

        it('should unfavorite record', function() {
            let spy = sinon.spy(this.callbacks, 'success');
            let module = 'Contacts';
            let id = '1234';

            let expectedAttributes = {id: id, my_favorite: false};
            this.server.respondWith(
                'PUT',
                '/rest/v10/Contacts/1234/unfavorite',
                [200, {'Content-Type': 'application/json'}, JSON.stringify(expectedAttributes)]
            );

            let request = this.api.favorite(module, id, false, this.callbacks);
            this.server.respond();

            sinon.assert.calledWith(spy, expectedAttributes, request);
            spy.restore();
        });
    });

    describe('Relationship CRUD actions', function() {

        it('should fetch relationships', function() {
            var spy = sinon.spy(this.callbacks, 'success'),
                module = "opportunities", data = null,
                attributes = {
                    id: "1",
                    link: "contacts",
                },
                respFixture = this.fixtures["rest/v10/opportunities/1/link/contacts"].GET.response;

            this.server.respondWith("GET", "/rest/v10/opportunities/1/link/contacts",
                [200, {"Content-Type":"application/json"},
                    JSON.stringify(respFixture)]);

            this.api.relationships("read", module, attributes, null, this.callbacks);
            this.server.respond();

            expect(spy.getCall(0).args[0]).toEqual(respFixture);
            data = JSON.parse(this.server.requests[0].responseText);
            expect(data.records.length).toEqual(3);
            expect(data.next_offset).toEqual(2);
            spy.restore();
        });


        it('should create a relationship', function() {
            var fixture = this.fixtures["rest/v10/opportunities/1/link/contacts"].POST.response,
                spy = sinon.spy(this.callbacks, 'success'),
                module = "opportunities",
                req = null, record = null,
                attributes = {
                    id: '1',
                    link: "contacts",
                    related: {
                        first_name: "Ronald",
                        last_name: "McDonald",
                        opportunity_role: "Influencer",
                    },
                };

            this.server.respondWith("POST", "/rest/v10/opportunities/1/link/contacts",
                [200, {"Content-Type":"application/json"},
                    JSON.stringify(fixture)]);

            this.api.relationships("create", module, attributes, null, this.callbacks);

            this.server.respond();

            req = this.server.requests[0];
            expect(JSON.parse(req.requestBody)).toEqual(attributes.related);
            expect(spy.getCall(0).args[0]).toEqual(fixture);
            expect(req.requestBody).toEqual(JSON.stringify(attributes.related));
            record = JSON.parse(req.responseText).record;
            expect(record.name).toEqual(fixture.record.name);
            spy.restore();
        });


        it('should update a relationship', function() {
            var respFixture = this.fixtures["rest/v10/opportunities/1/link/contacts"].PUT.response,
                module = "opportunities",
                requestBody = null,
                spy = sinon.spy(this.callbacks, 'success'),
                attributes = {
                    id: '1',
                    link: "contacts",
                    relatedId: "2",
                    related: {
                        opportunity_role: "Primary Decision Maker",
                    },
                };

            this.server.respondWith("PUT", "/rest/v10/opportunities/1/link/contacts/2",
                [200, {"Content-Type":"application/json"}, JSON.stringify(respFixture)]);

            this.api.relationships("update", module, attributes, null, this.callbacks);

            this.server.respond();
            expect(spy.getCall(0).args[0]).toEqual(respFixture);
            requestBody = this.server.requests[0].requestBody;
            expect(requestBody).toEqual(JSON.stringify(attributes.related));
            spy.restore();
        });

        it('should delete a relationship', function() {
            var fixture = this.fixtures["rest/v10/opportunities/1/link/contacts"],
                module = "opportunities",
                spy = sinon.spy(this.callbacks, 'success'),
                attributes = {
                    id: '1',
                    link: "contacts",
                    relatedId: "2",
                };

            this.server.respondWith("DELETE", "/rest/v10/opportunities/1/link/contacts/2",
                [200, {"Content-Type":"application/json"}, JSON.stringify(fixture.DELETE.response)]);

            this.api.relationships("delete", module, attributes, null, this.callbacks);

            this.server.respond();
            expect(this.server.requests[0].requestBody).toBeNull();
            expect(spy.getCall(0).args[0]).toEqual(fixture.DELETE.response);
            spy.restore();
        });
    });

    describe('relatedLeanCount GET action', function() {

        it('should fetch relatedLeanCount', function() {
            var spy = sinon.spy(this.callbacks, 'success'),
                module = "opportunities", data = null,
                attributes = {
                    id: "1",
                    link: "contacts",
                },
                respFixture = this.fixtures["rest/v10/opportunities/1/link/contacts/leancount"].GET.response;

            this.server.respondWith("GET", "/rest/v10/opportunities/1/link/contacts/leancount",
                [200, {"Content-Type":"application/json"},
                    JSON.stringify(respFixture)]);

            this.api.relatedLeanCount(module, attributes, null, this.callbacks);
            this.server.respond();

            expect(spy.getCall(0).args[0]).toEqual(respFixture);
            data = JSON.parse(this.server.requests[0].responseText);
            expect(data.record_count).toEqual(5);
            expect(data.has_more).toEqual(true);
            spy.restore();
        });
    });

    describe('Password', function() {

        it('should verify password', function() {
            var callspy = sinon.spy(this.api, 'call');

            this.server.respondWith("POST", "/rest/v10/me/password",
                [200, {"Content-Type":"application/json"},
                    JSON.stringify({current_user: {valid: true}})]);
            this.api.verifyPassword("passwordtocheck", null);

            this.server.respond();

            expect(callspy).toHaveBeenCalled();
            expect(callspy.getCall(0).args[0]).toEqual("create");
            expect(callspy.getCall(0).args[1]).toEqual("/rest/v10/me/password");
            expect(callspy.getCall(0).args[2].password_to_verify).toEqual("passwordtocheck");
            callspy.restore();
        });

        it('should update password', function() {
            var callspy = sinon.spy(this.api, 'call');

            this.server.respondWith("PUT", "/rest/v10/me/password",
                [200, {"Content-Type":"application/json"},
                    JSON.stringify({current_user: {valid: true}})]);
            this.api.updatePassword("old", "new", null);

            this.server.respond();

            expect(callspy).toHaveBeenCalled();
            expect(callspy.getCall(0).args[0]).toEqual("update");
            expect(callspy.getCall(0).args[1]).toEqual("/rest/v10/me/password");
            expect(callspy.getCall(0).args[2].new_password).toEqual("new");
            expect(callspy.getCall(0).args[2].old_password).toEqual("old");
            callspy.restore();
        });

    });

    describe('Metadata actions', function() {

        it('should log a deprecation warning if old signature is used', function() {
            sinon.stub(this.api, 'call');
            var warnStub = sinon.stub(console, 'warn');

            this.api.getMetadata('hash', '', '', '', '');
            expect(warnStub).toHaveBeenCalled();

            warnStub.reset();

            this.api.getMetadata({});
            expect(warnStub).not.toHaveBeenCalled();
        });

        it('should delegate to the call method', function() {
            var callspy = sinon.spy(this.api, 'call');

            this.server.respondWith("GET", "/rest/v10/metadata\\?module_filter=Contacts&module_dependencies=1",
                [200, {"Content-Type":"application/json"},
                    JSON.stringify(this.fixtures.metadata.modules.Contacts)]);
            this.api.getMetadata({modules: ['Contacts'], callbacks: this.callbacks});
            this.server.respond();

            expect(callspy).toHaveBeenCalled();
            expect(callspy.getCall(0).args[1]).toEqual("/rest/v10/metadata?" +
                "module_filter=Contacts&module_dependencies=1");
            callspy.restore();
        });

        it('should handle options params', function() {
            var callstub = sinon.stub(this.api, 'call');

            this.api.getMetadata({
                modules: ['Contacts'],
                callbacks: this.callbacks,
                params: {lang: 'en_us'},
            });

            expect(callstub).toHaveBeenCalled();
            expect(callstub.getCall(0).args[1]).toEqual("/rest/v10/metadata?" +
                "lang=en_us&module_filter=Contacts&module_dependencies=1");
            callstub.restore();
        });

        it('should retrieve metadata', function() {
            var modules = ["Contacts"],
                spy = sinon.spy(this.callbacks, 'success');
            //this.api.debug=true;
            this.server.respondWith("GET", "/rest/v10/metadata\\?module_filter=Contacts&module_dependencies=1",
                [200, {"Content-Type":"application/json"},
                    JSON.stringify(this.fixtures.metadata.modules.Contacts)]);

            this.api.getMetadata({
                modules: modules,
                callbacks: this.callbacks,
            });
            this.server.respond(); //tell server to respond to pending async call

            expect(spy).toHaveBeenCalled();
            expect(spy.getCall(0).args[0]).toEqual(this.fixtures.metadata.modules.Contacts);
            spy.restore();
        });

        it('should retrieve public metadata', function() {
            let callstub = sinon.stub(this.api, 'call');

            this.api.getMetadata({
                public: true,
            });

            expect(callstub).toHaveBeenCalled();
            expect(callstub.getCall(0).args[1]).toEqual('/rest/v10/metadata/public?module_dependencies=1');
            callstub.restore();
        });
    });

    describe('CSS API', function() {
        it('should request the desired theme for the specified platform', function() {
            let spy = sinon.spy(this.callbacks, 'success');
            let url = 'cache/themes/clients/my-platform/my-theme/styling.css';
            let expectedAttributes = {
                url: [url],
            };

            this.server.respondWith(
                'GET',
                '/rest/v10/css\\?platform=my-platform&themeName=my-theme',
                [200, {'Content-Type': 'text/css'}, JSON.stringify(expectedAttributes)]
            );

            let request = this.api.css('my-platform', 'my-theme', this.callbacks);
            this.server.respond();

            sinon.assert.calledWith(spy, expectedAttributes, request);
            spy.restore();
        });
    });

    describe('File actions', function() {

        it('should fetch list of files', function() {

            this.sandbox.stub(this.storage, 'get')
                .withArgs('AuthAccessToken').returns('file-oauth-token');

            let stub = sinon.stub(this.callbacks, 'success');

            let response = {
                filename: {
                    'content-type': 'application/pdf',
                    'content-length': 64869,
                    'name': '10.1.1.56.4713.pdf',
                    'uri': 'http://localhost:8888/sugarcrm/rest/v10/Notes/1234/file/filename',
                },
            };

            let xhr = nise.fakeServer.create();

            this.api.file('read', {
                module: 'Notes',
                id: '1234',
            }, null, this.callbacks);

            expect(xhr.requests[0].url).toMatch('/rest/v10/Notes/1234/file');
            expect(xhr.requests[0].method).toBe('GET');
            expect(xhr.requests[0].requestHeaders).toEqual(jasmine.objectContaining({
                'OAuth-Token': 'file-oauth-token',
            }));
            xhr.requests[0].respond(200, {'Content-Type':'application/json'}, JSON.stringify(response));

            expect(stub).toHaveBeenCalledOnce();
            sinon.assert.calledWith(stub, response);
            stub.restore();
        });

        it('should fetch a file', function() {
            this.sandbox.stub(this.storage, 'get')
                .withArgs('AuthAccessToken').returns('file-oauth-token');

            let stub = sinon.stub(this.callbacks, 'success');

            let xhr = nise.fakeServer.create();

            this.api.file('read', {
                module: 'Notes',
                id: '1234',
                field: 'filename',
            }, null, this.callbacks);

            expect(xhr.requests[0].url).toMatch('/rest/v10/Notes/1234/file');
            expect(xhr.requests[0].method).toBe('GET');
            expect(xhr.requests[0].requestHeaders).toEqual(jasmine.objectContaining({
                'OAuth-Token': 'file-oauth-token',
            }));
            xhr.requests[0].respond(200, {'Content-Type':'application/json'}, '{}');

            expect(stub).toHaveBeenCalledOnce();
            sinon.assert.calledWith(stub, {});
            stub.restore();
        });

        it('should upload files', function() {
            this.sandbox.stub(this.storage, 'get')
                .withArgs('AuthAccessToken').returns('file-oauth-token');

            let stub = sinon.stub(this.callbacks, 'success');

            let xhr = nise.fakeServer.create();

            const fileObject = new Blob(['I am a file']); // IE 11 and Edge don't support the File() constructor
            this.api.file(
                'create',
                {
                    module: 'Contacts',
                    id: '1',
                    field: 'picture',
                },
                [{files: [fileObject]}],
                this.callbacks
            );

            expect(xhr.requests[0].url).toMatch('/rest/v10/Contacts/1/file/picture');
            expect(xhr.requests[0].method).toBe('POST');
            expect(xhr.requests[0].requestHeaders).toEqual(jasmine.objectContaining({
                'OAuth-Token': 'file-oauth-token',
            }));
            let resp = this.fixtures['rest/v10/Contacts/1/file/picture'].POST.response;
            xhr.requests[0].respond(200, {'Content-Type': 'application/json'}, JSON.stringify(resp));

            expect(stub).toHaveBeenCalledOnce();
            sinon.assert.calledWith(stub, resp);
            stub.restore();
        });

        it('should delete files', function() {

            this.sandbox.stub(this.storage, 'get')
                .withArgs('AuthAccessToken').returns('file-oauth-token');

            let stub = sinon.stub(this.callbacks, 'success');

            let xhr = nise.fakeServer.create();

            this.api.file('delete', {
                module: 'Contacts',
                id: '1',
                field: 'picture',
            }, null, this.callbacks);

            expect(xhr.requests[0].url).toMatch('/rest/v10/Contacts/1/file/picture');
            expect(xhr.requests[0].method).toBe('DELETE');
            expect(xhr.requests[0].requestHeaders).toEqual(jasmine.objectContaining({
                'OAuth-Token': 'file-oauth-token',
            }));
            let resp = this.fixtures['rest/v10/Contacts/1/file/picture'].DELETE.response;
            xhr.requests[0].respond(200, {'Content-Type':'application/json'}, JSON.stringify(resp));

            expect(stub).toHaveBeenCalled();
            sinon.assert.calledWith(stub, resp);
            stub.restore();
        });

        it('should upload temporary files', function() {
            let stub = sinon.stub(this.callbacks, 'success');

            let resp = this.fixtures['rest/v10/Contacts/temp/file/picture'].POST.response;
            this.server.respondWith('POST', /rest\/v10\/Contacts\/temp\/file\/picture.*/,
                [200, {'Content-Type':'application/json'}, JSON.stringify(resp)]);

            this.api.file('create', {
                module: 'Contacts',
                id: 'temp',
                field: 'picture',
            }, null, this.callbacks);
            this.server.respond();
            expect(stub).toHaveBeenCalled();
            sinon.assert.calledWith(stub, resp);
            stub.restore();
        });

    });

    describe('Misc actions', function() {

        it("should fetch server info", function() {
            var spy = sinon.spy(this.callbacks, 'success');

            this.server.respondWith("GET", /\/rest\/v10\/ServerInfo.*/,
                [200, {"Content-Type":"application/json"},
                    JSON.stringify({
                        "flavor": "ENT",
                        "version": "6.6",
                    }),
                ]);

            this.api.info(this.callbacks);
            this.server.respond();

            expect(spy).toHaveBeenCalled();
            expect(spy.getCall(0).args[0]).toBeDefined();
            spy.restore();
        });

        it('should ping server', function() {
            let spy = sinon.spy(this.callbacks, 'success');

            this.server.respondWith(
                'GET',
                /.*\/rest\/v10\/ping/,
                [200, {'Content-Type': 'application/json'}, '"pong"']
            );

            this.api.ping(null, this.callbacks);
            this.server.respond();

            expect(spy).toHaveBeenCalled();
            spy.restore();
        });

        it('should ping server with an action', function() {
            let spy = sinon.spy(this.callbacks, 'success');

            this.server.respondWith(
                'GET',
                /.*\/rest\/v10\/ping\/some_action/,
                [200, {'Content-Type': 'application/json'}, '"some data"']
            );

            this.api.ping('some_action', this.callbacks);
            this.server.respond();

            expect(spy).toHaveBeenCalled();
            spy.restore();
        });

    });

    describe("Authentication", function() {

        it("should be able to detect when to refresh auth token", function() {

            this.sandbox.stub(this.storage, 'get')
                .withArgs('AuthRefreshToken').returns('refresh-me');

            this.api.setRefreshingToken(true);
            expect(this.api.needRefreshAuthToken()).toBeFalsy();

            this.api.setRefreshingToken(false);
            expect(this.api.needRefreshAuthToken("/rest/v10/Accounts/xyz", "need_login")).toBeFalsy();
            expect(this.api.needRefreshAuthToken("Accounts/xyz", "conflict")).toBeFalsy();
            expect(this.api.needRefreshAuthToken("/rest/v10/oauth2/token", "invalid_grant")).toBeFalsy();
            expect(
                this.api.needRefreshAuthToken("http://localhost:8888/sugarcrm/rest/v10/oauth2/logout", "invalid_grant")
            ).toBeFalsy();
            expect(
                this.api.needRefreshAuthToken("http://localhost:8888/sugarcrm/rest/v10/Contacts", "invalid_grant")
            ).toBeTruthy();
            expect(this.api.needRefreshAuthToken("../sugarcrm/rest/v10/search", "invalid_grant")).toBeTruthy();

        });

        it('should login users with correct credentials', function() {

            let spy = this.sandbox.spy(this.callbacks, 'success');
            let stored = {};
            let setStub = this.sandbox.stub(this.storage, 'set').callsFake((key, value) => {
                stored[key] = value;
            });
            this.sandbox.stub(this.storage, 'get').callsFake((key) => stored[key]);
            let requestBody;
            let extraInfo = {
                'uuid': 'xyz',
                'model': 'iPhone3,1',
                'osVersion': '5.0.1',
                'carrier': 'att',
                'appVersion': 'SugarMobile 1.0',
                'ismobile': true,
            };

            this.server.respondWith("POST", "/rest/v10/oauth2/token\\?platform=",
                [200, {"Content-Type":"application/json"},
                    JSON.stringify(this.fixtures["/rest/v10/oauth2/token"].POST.response)]);

            this.api.login({username: "admin", password: "password"}, extraInfo, this.callbacks);
            this.server.respond();

            expect(spy).toHaveBeenCalled();
            expect(spy.getCall(0).args[0]).toEqual(this.fixtures["/rest/v10/oauth2/token"].POST.response);

            expect(this.api.isAuthenticated()).toBeTruthy();
            sinon.assert.calledWith(setStub, 'AuthAccessToken', '55000555');
            sinon.assert.calledWith(setStub, 'AuthRefreshToken', 'abc');
            sinon.assert.calledWith(setStub, 'DownloadToken', 'qwerty');

            requestBody = JSON.parse(this.server.requests[0].requestBody);
            expect(requestBody['client_info']).toBeDefined();
            expect(requestBody['client_info'].uuid).toEqual(extraInfo.uuid);
            expect(requestBody.username).toEqual('admin');
        });

        it('should not login users with incorrect credentials', function() {

            let spy = sinon.spy(this.callbacks, 'error');
            let cutSpy = sinon.spy(this.storage, 'cut');

            let response = {"error": "need_login", "error_description": "some desc"};
            this.server.respondWith("POST", /.*\/oauth2\/token.*/,
                [401, {"Content-Type":"application/json"}, JSON.stringify(response) ]);

            var request = this.api.login({username:"invalid", password:"invalid"}, null, this.callbacks);
            var rspy = sinon.spy(request, "execute");

            this.server.respond();

            expect(spy).toHaveBeenCalled();
            expect(spy.getCall(0).args[0].status).toEqual(401);
            expect(spy.getCall(0).args[0].code).toEqual("need_login");

            expect(this.api.isAuthenticated()).toBeFalsy();

            sinon.assert.calledWith(cutSpy, 'AuthAccessToken');
            sinon.assert.calledWith(cutSpy, 'AuthRefreshToken');
            sinon.assert.calledWith(cutSpy, 'DownloadToken');

            // this spy is created after the method gets called
            // so, this assertion means that 'executes' is not called the second time
            expect(rspy).not.toHaveBeenCalled();

            spy.restore();
            cutSpy.restore();
            rspy.restore();
        });

        it('should handle multiple requests and refresh token in case of invalid_grant response', function() {
            this.sandbox.stub(this.storage, 'get')
                .withArgs('AuthAccessToken').returns('xyz')
                .withArgs('AuthRefreshToken').returns('qwe');

            let setStub = this.sandbox.stub(this.storage, 'set');

            let espy = sinon.spy(this.callbacks, 'error');
            let cspy = sinon.spy(this.callbacks, 'complete');
            let sspy = sinon.spy(this.callbacks, 'success');

            let xhr = nise.fakeServer.create();

            let request = this.api.records('read', 'Accounts', null, null, this.callbacks);
            let rspy = sinon.spy(request, 'execute');
            let request2 = this.api.records('read', 'Bugs', null, null, this.callbacks);
            let rspy2 = sinon.spy(request2, 'execute');
            let request3 = this.api.records('read', 'Calls', null, null, this.callbacks);
            let rspy3 = sinon.spy(request3, 'execute');

            let headers = {'Content-Type': 'application/json'};
            let invalidBody = JSON.stringify({
                error: 'invalid_grant',
                error_description: 'some desc',
            });

            expect(xhr.requests[0].url).toBe('/rest/v10/Accounts');
            expect(xhr.requests[0].requestHeaders).toEqual(jasmine.objectContaining({'OAuth-Token': 'xyz'}));
            xhr.requests[0].respond(401, headers, invalidBody);

            expect(xhr.requests[1].url).toBe('/rest/v10/Bugs');
            expect(xhr.requests[1].requestHeaders).toEqual(jasmine.objectContaining({'OAuth-Token': 'xyz'}));
            xhr.requests[1].respond(401, headers, invalidBody);

            expect(xhr.requests[2].url).toBe('/rest/v10/Calls');
            expect(xhr.requests[2].requestHeaders).toEqual(jasmine.objectContaining({'OAuth-Token': 'xyz'}));
            xhr.requests[2].respond(401, headers, invalidBody);

            expect(xhr.requests[3].url).toBe('/rest/v10/oauth2/token?platform=');
            xhr.requests[3].respond(
                200,
                {'Content-Type': 'application/json'},
                JSON.stringify(this.fixtures['/rest/v10/oauth2/token'].POST.response)
            );

            expect(xhr.requests[4].url).toBe('/rest/v10/Accounts');
            expect(xhr.requests[4].requestHeaders).toEqual(jasmine.objectContaining({'OAuth-Token': 'xyz'}));
            xhr.requests[4].respond(200, headers, JSON.stringify(this.fixtures['/rest/v10/Accounts'].GET.response));

            expect(xhr.requests[5].url).toBe('/rest/v10/Bugs');
            expect(xhr.requests[5].requestHeaders).toEqual(jasmine.objectContaining({'OAuth-Token': 'xyz'}));
            xhr.requests[5].respond(200, headers, JSON.stringify(this.fixtures['/rest/v10/Bugs'].GET.response));

            expect(xhr.requests[6].url).toBe('/rest/v10/Calls');
            expect(xhr.requests[6].requestHeaders).toEqual(jasmine.objectContaining({'OAuth-Token': 'xyz'}));
            xhr.requests[6].respond(200, headers, JSON.stringify(this.fixtures['/rest/v10/Calls'].GET.response));

            expect(xhr.requests.length).toBe(7);

            sinon.assert.calledWith(setStub, 'AuthAccessToken', '55000555');
            sinon.assert.calledWith(setStub, 'AuthRefreshToken', 'abc');
            sinon.assert.calledOnce(rspy);
            sinon.assert.calledOnce(rspy2);
            sinon.assert.calledOnce(rspy3);
            expect(cspy.callCount).toEqual(3);
            sinon.assert.notCalled(espy);
            expect(sspy.callCount).toEqual(3);

            espy.restore();
            cspy.restore();
            sspy.restore();
            rspy.restore();
            rspy2.restore();
            rspy3.restore();
        });

        it('should pass error to original callback ' +
            'in case of invalid_grant response happens and the original request fails', function() {

            this.sandbox.stub(this.storage, 'get')
                .withArgs('AuthAccessToken').returns('xyz')
                .withArgs('AuthRefreshToken').returns('qwe');

            let setStub = this.sandbox.stub(this.storage, 'set');

            let espy = sinon.spy(this.callbacks, 'error');
            let cspy = sinon.spy(this.callbacks, 'complete');
            let sspy = sinon.spy(this.callbacks, 'success');

            let xhr = nise.fakeServer.create();

            let request = this.api.records('read', 'Accounts', null, null, this.callbacks);
            let rspy = sinon.spy(request, 'execute');

            let headers = {'Content-Type': 'application/json'};
            let invalidBody = JSON.stringify({
                error: 'invalid_grant',
                error_description: 'some desc',
            });

            expect(xhr.requests[0].url).toBe('/rest/v10/Accounts');
            expect(xhr.requests[0].requestHeaders).toEqual(jasmine.objectContaining({'OAuth-Token': 'xyz'}));
            xhr.requests[0].respond(401, headers, invalidBody);

            expect(xhr.requests[1].url).toBe('/rest/v10/oauth2/token?platform=');
            xhr.requests[1].respond(200, {'Content-Type': 'application/json'}, JSON.stringify(
                this.fixtures['/rest/v10/oauth2/token'].POST.response
            ));

            expect(xhr.requests[2].url).toBe('/rest/v10/Accounts');
            expect(xhr.requests[2].requestHeaders).toEqual(jasmine.objectContaining({'OAuth-Token': 'xyz'}));
            xhr.requests[2].respond(404, headers, invalidBody);

            sinon.assert.calledWith(setStub, 'AuthAccessToken', '55000555');
            sinon.assert.calledWith(setStub, 'AuthRefreshToken', 'abc');

            expect(xhr.requests.length).toBe(3);

            sinon.assert.calledOnce(rspy);
            sinon.assert.calledOnce(espy);
            sinon.assert.calledOnce(cspy);
            sinon.assert.notCalled(sspy);
            sinon.assert.calledWith(espy, sinon.match.instanceOf(Api.HttpError));
            sinon.assert.calledWith(espy, sinon.match({status: 404}));

            espy.restore();
            cspy.restore();
            sspy.restore();
        });

        it('should handle multiple requests and stop refreshing ' +
            'in case of invalid_grant response happens more than once in a row', function() {

            this.sandbox.stub(this.storage, 'get')
                .withArgs('AuthAccessToken').returns('xyz')
                .withArgs('AuthRefreshToken').returns('qwe');

            let espy = sinon.spy(this.callbacks, 'error');
            let cspy = sinon.spy(this.callbacks, 'complete');
            let sspy = sinon.spy(this.callbacks, 'success');

            let xhr = nise.fakeServer.create();

            let request = this.api.records('read', 'Accounts', null, null, this.callbacks);
            let rspy = sinon.spy(request, 'execute');
            let request2 = this.api.records('read', 'Contacts', null, null, this.callbacks);
            let rspy2 = sinon.spy(request2, 'execute');
            let request3 = this.api.records('read', 'Meetings', null, null, this.callbacks);
            let rspy3 = sinon.spy(request3, 'execute');

            let headers = {'Content-Type': 'application/json'};
            let invalidBody = JSON.stringify({
                error: 'invalid_grant',
                error_description: 'some desc',
            });

            expect(xhr.requests[0].url).toBe('/rest/v10/Accounts');
            expect(xhr.requests[0].requestHeaders).toEqual(jasmine.objectContaining({'OAuth-Token': 'xyz'}));
            xhr.requests[0].respond(401, headers, invalidBody);

            expect(xhr.requests[1].url).toBe('/rest/v10/Contacts');
            expect(xhr.requests[1].requestHeaders).toEqual(jasmine.objectContaining({'OAuth-Token': 'xyz'}));
            xhr.requests[1].respond(401, headers, invalidBody);

            expect(xhr.requests[2].url).toBe('/rest/v10/Meetings');
            expect(xhr.requests[2].requestHeaders).toEqual(jasmine.objectContaining({'OAuth-Token': 'xyz'}));
            xhr.requests[2].respond(401, headers, invalidBody);

            expect(xhr.requests[3].url).toBe('/rest/v10/oauth2/token?platform=');
            xhr.requests[3].respond(400, headers, invalidBody);

            expect(xhr.requests.length).toBe(4);

            sinon.assert.notCalled(rspy);
            sinon.assert.notCalled(rspy2);
            sinon.assert.notCalled(rspy3);
            sinon.assert.callCount(espy, 3);
            sinon.assert.callCount(cspy, 3);
            sinon.assert.notCalled(sspy);
            sinon.assert.calledWith(espy, sinon.match.instanceOf(Api.HttpError));
            sinon.assert.calledWith(espy, sinon.match({status: 401}));

            espy.restore();
            cspy.restore();
            sspy.restore();
            rspy.restore();
            rspy2.restore();
            rspy3.restore();
        });

        it('should not refresh token in case of invalid_grant response happens for auth request', function() {

            let cutStub = this.sandbox.stub(this.storage, 'cut');

            let espy = sinon.spy(this.callbacks, 'error');
            let cspy = sinon.spy(this.callbacks, 'complete');
            let sspy = sinon.spy(this.callbacks, 'success');

            let xhr = nise.fakeServer.create();

            this.api.login({username: 'a', password: 'b'}, null, this.callbacks);

            expect(xhr.requests[0].url).toBe('/rest/v10/oauth2/token?platform=');
            xhr.requests[0].respond(400, {'Content-Type': 'application/json'}, JSON.stringify({
                error: 'invalid_grant',
                error_description: 'some desc',
            }));

            expect(xhr.requests.length).toBe(1);

            sinon.assert.calledWith(cutStub, 'AuthAccessToken');
            sinon.assert.calledWith(cutStub, 'AuthRefreshToken');

            sinon.assert.calledOnce(espy);
            sinon.assert.calledOnce(cspy);
            sinon.assert.notCalled(sspy);
            sinon.assert.calledWith(espy, sinon.match.instanceOf(Api.HttpError));
            sinon.assert.calledWith(espy, sinon.match({status: 400}));

            espy.restore();
            cspy.restore();
            sspy.restore();
        });

        it('should not refresh token in case of invalid_grant while retrying queued requests', function() {

            this.sandbox.stub(this.storage, 'get')
                .withArgs('AuthAccessToken').returns('xyz')
                .withArgs('AuthRefreshToken').returns('qwe');

            let setStub = this.sandbox.stub(this.storage, 'set');
            let cutStub = this.sandbox.stub(this.storage, 'cut');

            let espy = sinon.spy(this.callbacks, 'error');
            let cspy = sinon.spy(this.callbacks, 'complete');
            let sspy = sinon.spy(this.callbacks, 'success');

            let xhr = nise.fakeServer.create();

            this.api.records('read', 'Accounts', null, null, this.callbacks);

            expect(xhr.requests[0].url).toBe('/rest/v10/Accounts');
            expect(xhr.requests[0].requestHeaders).toEqual(jasmine.objectContaining({'OAuth-Token': 'xyz'}));
            xhr.requests[0].respond(401, {'Content-Type': 'application/json'}, JSON.stringify({
                error: 'invalid_grant',
                error_description: 'some desc',
            }));

            expect(xhr.requests[1].url).toBe('/rest/v10/oauth2/token?platform=');
            xhr.requests[1].respond(200, {'Content-Type': 'application/json'}, JSON.stringify(
                this.fixtures['/rest/v10/oauth2/token'].POST.response
            ));

            sinon.assert.calledWith(setStub, 'AuthAccessToken', '55000555');
            sinon.assert.calledWith(setStub, 'AuthRefreshToken', 'abc');

            // simulate invalid_grant again
            expect(xhr.requests[2].url).toBe('/rest/v10/Accounts');
            expect(xhr.requests[2].requestHeaders).toEqual(jasmine.objectContaining({'OAuth-Token': 'xyz'}));
            xhr.requests[2].respond(401, {'Content-Type': 'application/json'}, JSON.stringify({
                error: 'invalid_grant',
                error_description: 'some desc',
            }));

            sinon.assert.calledWith(cutStub, 'AuthAccessToken');
            sinon.assert.calledWith(cutStub, 'AuthRefreshToken');

            expect(xhr.requests.length).toBe(3);

            sinon.assert.calledOnce(espy);
            sinon.assert.calledOnce(cspy);
            sinon.assert.notCalled(sspy);
            sinon.assert.calledWith(espy, sinon.match.instanceOf(Api.HttpError));
            sinon.assert.calledWith(espy, sinon.match({status: 401}));

            espy.restore();
            cspy.restore();
            sspy.restore();
        });

        it('should log user out', function() {
            let spy = sinon.spy(this.callbacks, 'success');
            let cutSpy = sinon.spy(this.storage, 'cut');

            this.server.respondWith(
                'POST',
                '/rest/v10/oauth2/logout',
                [200, {'Content-Type': 'application/json'}, '{"success": true}']
            );

            this.api.logout(this.callbacks);
            this.server.respond();

            expect(spy).toHaveBeenCalled();

            expect(this.api.isAuthenticated()).toBeFalsy();
            sinon.assert.calledWith(cutSpy, 'AuthAccessToken');
            sinon.assert.calledWith(cutSpy, 'AuthRefreshToken');
            sinon.assert.calledWith(cutSpy, 'DownloadToken');

            spy.restore();
            cutSpy.restore();
        });

        describe('External logins', function() {
            it('should let you set the external login status', function() {
                let originalExternalLogin = this.api.isExternalLogin();
                let newExternalLogin = !originalExternalLogin;
                this.api.setExternalLogin(newExternalLogin);
                expect(this.api.isExternalLogin()).toEqual(newExternalLogin);
                this.api.setExternalLogin(originalExternalLogin);
            });

            it('should call the externalLoginUICallback against the provided error url', function() {
                let callback = sinon.spy();
                let api = Api.createInstance({
                    externalLoginUICallback: callback,
                });
                let error = {
                    payload: {
                        url: 'http://example.com',
                    },
                };
                api.handleExternalLogin(new Api.HttpRequest({}), error, $.noop);
                sinon.assert.calledWith(callback, error.payload.url);
            });

            it('should call onError but stop before _refreshTokenSuccess if auth failed', function() {
                let onErrorStub = sinon.stub();
                let successStub = sinon.stub();

                return new Promise((resolve) => {
                    let complete = function() {
                        $(window).off('message', complete);
                        resolve();
                    };

                    $(window).on('message', complete);

                    this.api.setRefreshTokenSuccessCallback(successStub);
                    this.api.handleExternalLogin(new Api.HttpRequest({}), {}, onErrorStub);

                    window.postMessage(JSON.stringify({access_token: null, external_login: true}), '*');
                }).then(() => {
                    expect(onErrorStub).toHaveBeenCalled();
                    expect(successStub).not.toHaveBeenCalled();
                });
            });

            it('should not call onError and return if not external login', function() {
                let onErrorStub = sinon.stub();

                return new Promise((resolve) => {
                    let complete = function() {
                        $(window).off('message', complete);
                        resolve();
                    };

                    $(window).on('message', complete);

                    this.api.handleExternalLogin(new Api.HttpRequest({}), {}, onErrorStub);

                    window.postMessage(JSON.stringify({some_token: null}), '*');
                }).then(() => {
                    sinon.assert.callCount(onErrorStub, 0);
                });
            });
        });
    });

    describe('Token refresh during QRR (SUS-1163)', function() {
        let json = {'Content-Type': 'application/json'};
        let invalidGrant = JSON.stringify({error: 'invalid_grant', error_description: 'expired'});
        let qrrBody = JSON.stringify({error: 'qrr_in_progress', error_message: 'maintenance'});
        let tokenUrl = '/rest/v10/oauth2/token?platform=';

        let headers = function(extra) {
            return _.extend({}, json, extra || {});
        };

        let tokenRequests = function(xhr) {
            return _.filter(xhr.requests, function(r) {
                return r.url === tokenUrl;
            });
        };

        let fakeCrosstab = function(deliverToMaster, deferReady) {
            let handlers = {};
            let ready = [];
            let ct = function(cb) {
                if (deferReady) {
                    ready.push(cb);
                } else {
                    cb();
                }
            };
            ct.becomeReady = function() {
                _.each(ready.splice(0), function(cb) {
                    cb();
                });
            };
            ct.count = function(e) {
                return (handlers[e] || []).length;
            };
            ct.supported = true;
            ct.sent = [];
            ct.masterSent = [];
            ct.on = function(e, h) {
                (handlers[e] = handlers[e] || []).push(h);
            };
            ct.off = function(e, h) {
                if (arguments.length < 2) {
                    delete handlers[e];
                    return;
                }
                // As real crosstab: spliced in place, even mid-emit.
                let list = handlers[e] || [];
                let i = list.indexOf(h);
                if (i !== -1) {
                    list.splice(i, 1);
                }
            };
            // As real crosstab: the live array, its length read once, so a
            // listener removed mid-emit makes the next one be skipped.
            let deliver = function(e, d) {
                let list = handlers[e] || [];
                let n = list.length;
                for (let i = 0; i < n; i++) {
                    if (typeof list[i] === 'function') {
                        list[i]({data: d});
                    }
                }
            };
            ct.broadcast = function(e, d) {
                ct.sent.push([e, d]);
                deliver(e, d);
            };
            ct.emit = deliver;
            // A new master was promoted (the old one closed).
            ct.promote = function() {
                ct.emit('tabPromoted', 'tab2');
            };
            ct.broadcastMaster = function(e, d) {
                ct.masterSent.push([e, d]);
                if (deliverToMaster) {
                    _.each((handlers[e] || []).slice(), function(h) {
                        h({data: d});
                    });
                }
            };
            return ct;
        };

        beforeEach(function() {
            this.clock = sinon.useFakeTimers();
            sinon.stub(Math, 'random').returns(0);
            this.sandbox.stub(this.storage, 'get')
                .withArgs('AuthAccessToken').returns('xyz')
                .withArgs('AuthRefreshToken').returns('qwe');
            this.cutSpy = this.sandbox.spy(this.storage, 'cut');
            this.sandbox.stub(this.storage, 'set');
            this.xhr = nise.fakeServer.create();
            this.cb = {success: sinon.spy(), error: sinon.spy(), complete: sinon.spy()};
            this.hadCrosstab = 'crosstab' in window;
            this.originalCrosstab = window.crosstab;
        });

        afterEach(function() {
            this.xhr.restore();
            this.clock.restore();
            if (this.hadCrosstab) {
                window.crosstab = this.originalCrosstab;
            } else {
                delete window.crosstab;
            }
        });

        it('R1: keeps the queue through a 503 qrr_in_progress refresh and replays it once', function() {
            this.api.records('read', 'Accounts', null, null, this.cb);
            this.xhr.requests[0].respond(401, json, invalidGrant);

            expect(this.xhr.requests[1].url).toBe(tokenUrl);
            this.xhr.requests[1].respond(503, headers({'Retry-After': '10'}), qrrBody);

            sinon.assert.notCalled(this.cutSpy);
            sinon.assert.notCalled(this.cb.error);
            sinon.assert.notCalled(this.cb.complete);

            this.clock.tick(9999);
            expect(this.xhr.requests.length).toBe(2);
            this.clock.tick(1);
            expect(this.xhr.requests[2].url).toBe(tokenUrl);
            this.xhr.requests[2].respond(200, json,
                JSON.stringify(this.fixtures['/rest/v10/oauth2/token'].POST.response));

            expect(this.xhr.requests[3].url).toBe('/rest/v10/Accounts');
            this.xhr.requests[3].respond(200, json, JSON.stringify(this.fixtures['/rest/v10/Accounts'].GET.response));

            expect(this.xhr.requests.length).toBe(4);
            sinon.assert.calledOnce(this.cb.success);
            sinon.assert.calledOnce(this.cb.complete);
            sinon.assert.notCalled(this.cb.error);
            sinon.assert.notCalled(this.cutSpy);
        });

        it('R1b: queues requests that 401 while the refresh is waiting to retry', function() {
            this.api.records('read', 'Accounts', null, null, this.cb);
            this.xhr.requests[0].respond(401, json, invalidGrant);
            this.xhr.requests[1].respond(503, headers({'Retry-After': '10'}), qrrBody);

            this.api.records('read', 'Bugs', null, null, this.cb);
            this.xhr.requests[2].respond(401, json, invalidGrant);
            expect(tokenRequests(this.xhr).length).toBe(1);

            this.clock.tick(10000);
            expect(tokenRequests(this.xhr).length).toBe(2);
        });

        it('R2: login(refresh) keeps the tokens on a 503 qrr_in_progress and retries', function() {
            this.api.login(null, {refresh: true}, this.cb);
            this.xhr.requests[0].respond(503, json, qrrBody);

            sinon.assert.notCalled(this.cutSpy);
            sinon.assert.notCalled(this.cb.error);
            this.clock.tick(5000);
            expect(this.xhr.requests.length).toBe(2);
        });

        it('R3: login(refresh) clears the tokens on invalid_grant and does not retry', function() {
            this.api.login(null, {refresh: true}, this.cb);
            this.xhr.requests[0].respond(400, headers({'Retry-After': '1'}), invalidGrant);

            sinon.assert.called(this.cutSpy);
            sinon.assert.calledOnce(this.cb.error);
            this.clock.tick(60000);
            expect(this.xhr.requests.length).toBe(1);
        });

        it('R4: retries a 429 carrying Retry-After', function() {
            this.api.login(null, {refresh: true}, this.cb);
            this.xhr.requests[0].respond(429, headers({'Retry-After': '2'}), JSON.stringify({error: 'too_many'}));

            sinon.assert.notCalled(this.cb.error);
            this.clock.tick(2000);
            expect(this.xhr.requests.length).toBe(2);
        });

        it('R5: a 500 without a hint keeps the tokens and fails the queue once', function() {
            this.api.records('read', 'Accounts', null, null, this.cb);
            this.xhr.requests[0].respond(401, json, invalidGrant);
            this.xhr.requests[1].respond(500, json, JSON.stringify({error: 'fatal_error'}));

            sinon.assert.notCalled(this.cutSpy);
            sinon.assert.calledOnce(this.cb.error);
            sinon.assert.calledWith(this.cb.error, sinon.match({status: 500}));
            sinon.assert.calledOnce(this.cb.complete);
            this.clock.tick(60000);
            expect(this.xhr.requests.length).toBe(2);
        });

        it('R6: gives up after the 300 s budget and delivers the 503 once', function() {
            this.api.records('read', 'Accounts', null, null, this.cb);
            this.xhr.requests[0].respond(401, json, invalidGrant);

            for (let i = 0; i < 20; i++) {
                let pending = _.find(tokenRequests(this.xhr), function(r) {
                    return r.readyState !== 4;
                });
                if (!pending) {
                    break;
                }
                pending.respond(503, headers({'Retry-After': '60'}), qrrBody);
                this.clock.tick(60000);
            }

            // attempts at 0, 60, 120, 180, 240 and 300 s; a 7th would end past the budget
            expect(tokenRequests(this.xhr).length).toBe(6);
            sinon.assert.calledOnce(this.cb.error);
            sinon.assert.calledWith(this.cb.error, sinon.match({status: 503, code: 'qrr_in_progress'}));
            sinon.assert.calledOnce(this.cb.complete);
            sinon.assert.notCalled(this.cb.success);
            sinon.assert.notCalled(this.cutSpy);
        });

        it('R7: clamps Retry-After to 60 s', function() {
            this.api.login(null, {refresh: true}, this.cb);
            this.xhr.requests[0].respond(503, headers({'Retry-After': '3600'}), qrrBody);

            this.clock.tick(59999);
            expect(this.xhr.requests.length).toBe(1);
            this.clock.tick(1);
            expect(this.xhr.requests.length).toBe(2);
        });

        it('R11: a failed password login clears the stored tokens even on a 503', function() {
            this.api.login({username: 'u', password: 'p'}, null, this.cb);
            this.xhr.requests[0].respond(503, json, qrrBody);

            sinon.assert.called(this.cutSpy);
            sinon.assert.calledOnce(this.cb.error);
        });

        it('R12: a refresh refused with 403 clears the tokens and does not retry', function() {
            this.api.login(null, {refresh: true}, this.cb);
            this.xhr.requests[0].respond(403, json, JSON.stringify({error: 'not_authorized'}));

            sinon.assert.called(this.cutSpy);
            sinon.assert.calledOnce(this.cb.error);
            this.clock.tick(60000);
            expect(this.xhr.requests.length).toBe(1);
        });

        it('R13: logout cancels a pending refresh retry, revokes the tokens and completes', function() {
            let logoutDone = sinon.spy();
            this.api.records('read', 'Accounts', null, null, this.cb);
            this.xhr.requests[0].respond(401, json, invalidGrant);
            this.xhr.requests[1].respond(503, headers({'Retry-After': '10'}), qrrBody);

            this.api.logout({complete: logoutDone});
            sinon.assert.calledOnce(this.cb.error);
            sinon.assert.calledWith(this.cb.error, sinon.match({status: 0, textStatus: 'abort'}));
            // Storage is cleared once the logout is sent (L1); the logout
            // itself still carries the refresh token.
            sinon.assert.calledWith(this.cutSpy, 'AuthRefreshToken');
            expect(JSON.parse(_.last(this.xhr.requests).requestBody).refresh_token).toBe('qwe');
            sinon.assert.calledOnce(this.cb.complete);

            let logoutRequest = _.last(this.xhr.requests);
            expect(logoutRequest.url).toContain('/oauth2/logout');
            logoutRequest.respond(200, json, '{}');
            sinon.assert.calledOnce(logoutDone);

            this.clock.tick(60000);
            expect(tokenRequests(this.xhr).length).toBe(1);
        });

        it('R14: a retry whose stored refresh token changed ends as a cancel, sending nothing', function() {
            let stored = 'qwe';
            this.storage.get.withArgs('AuthRefreshToken').callsFake(function() {
                return stored;
            });
            let api = Api.createInstance({serverUrl: '/rest/v10', keyValueStore: this.storage});
            api.login(null, {refresh: true}, this.cb);
            this.xhr.requests[0].respond(503, headers({'Retry-After': '1'}), qrrBody);

            // A rotation and another user's sign-in look the same: the
            // queue may no longer be this session's.
            stored = 'rotated';
            this.clock.tick(1000);
            expect(this.xhr.requests.length).toBe(1);
            sinon.assert.calledWith(this.cb.error, sinon.match({textStatus: 'abort'}));
        });

        it('R15: a logout while a retry is in flight aborts it; no tokens are written', function() {
            this.api.records('read', 'Accounts', null, null, this.cb);
            this.xhr.requests[0].respond(401, json, invalidGrant);
            this.xhr.requests[1].respond(503, headers({'Retry-After': '1'}), qrrBody);
            this.clock.tick(1000);
            let inFlight = tokenRequests(this.xhr)[1];

            this.api.logout({});
            sinon.assert.calledWith(this.cb.error, sinon.match({textStatus: 'abort'}));
            sinon.assert.calledOnce(this.cb.complete);

            // aborted, so it can never deliver tokens
            expect(inFlight.aborted).toBe(true);
            sinon.assert.neverCalledWith(this.storage.set, 'AuthAccessToken', '55000555');
            sinon.assert.calledOnce(this.cb.error);
            sinon.assert.calledOnce(this.cb.complete);
            sinon.assert.notCalled(this.cb.success);
        });

        it('R16: another auth request failing during the wait keeps requests queued', function() {
            this.api.records('read', 'Accounts', null, null, this.cb);
            this.xhr.requests[0].respond(401, json, invalidGrant);
            this.xhr.requests[1].respond(503, headers({'Retry-After': '10'}), qrrBody);

            this.api.call('create', '/rest/v10/oauth2/sudo/admin', {}, {});
            _.last(this.xhr.requests).respond(500, json, JSON.stringify({error: 'fatal_error'}));

            this.api.records('read', 'Bugs', null, null, this.cb);
            _.last(this.xhr.requests).respond(401, json, invalidGrant);
            expect(tokenRequests(this.xhr).length).toBe(1);
        });

        it('R20: a retry that finds no stored token ends the refresh; later requests go out', function() {
            let stored = 'qwe';
            this.storage.get.withArgs('AuthRefreshToken').callsFake(function() {
                return stored;
            });
            let api = Api.createInstance({serverUrl: '/rest/v10', keyValueStore: this.storage});
            api.setRefreshTokenSuccessCallback(function(c) {
                c();
            });
            api.records('read', 'Accounts', null, null, this.cb);
            this.xhr.requests[0].respond(401, json, invalidGrant);
            this.xhr.requests[1].respond(503, headers({'Retry-After': '1'}), qrrBody);

            stored = null;
            this.clock.tick(1000);
            sinon.assert.calledOnce(this.cb.error);
            sinon.assert.calledWith(this.cb.error, sinon.match({status: 401, code: 'invalid_grant'}));
            sinon.assert.calledOnce(this.cb.complete);

            let count = this.xhr.requests.length;
            api.records('read', 'Bugs', null, null, {});
            expect(this.xhr.requests.length).toBe(count + 1);

            api.resetAuth();
            sinon.assert.calledOnce(this.cb.error);
            sinon.assert.calledOnce(this.cb.complete);
        });

        it('R21: a refresh refused with 403 reports the original 401 to queued requests', function() {
            this.api.records('read', 'Accounts', null, null, this.cb);
            this.xhr.requests[0].respond(401, json, invalidGrant);
            this.xhr.requests[1].respond(403, json, JSON.stringify({error: 'not_authorized'}));

            sinon.assert.calledOnce(this.cb.error);
            sinon.assert.calledWith(this.cb.error, sinon.match({status: 401, code: 'invalid_grant'}));
        });

        it('R22: cancelling a retry aborts the attempt in flight', function() {
            this.api.records('read', 'Accounts', null, null, this.cb);
            this.xhr.requests[0].respond(401, json, invalidGrant);
            this.xhr.requests[1].respond(503, headers({'Retry-After': '1'}), qrrBody);
            this.clock.tick(1000);
            let inFlight = tokenRequests(this.xhr)[1];

            this.api.resetAuth();
            expect(inFlight.aborted).toBe(true);
            sinon.assert.calledOnce(this.cb.error);
            sinon.assert.calledWith(this.cb.error, sinon.match({textStatus: 'abort'}));
        });

        it('R23: a retry of an explicit refresh_token gives up once storage is cleared', function() {
            let stored = 'qwe';
            this.storage.get.withArgs('AuthRefreshToken').callsFake(function() {
                return stored;
            });
            let api = Api.createInstance({serverUrl: '/rest/v10', keyValueStore: this.storage});
            api.login(null, {refresh: true, refresh_token: 'explicit'}, this.cb);
            this.xhr.requests[0].respond(503, headers({'Retry-After': '1'}), qrrBody);

            stored = null;
            this.clock.tick(1000);
            expect(this.xhr.requests.length).toBe(1);
            sinon.assert.calledOnce(this.cb.error);
        });

        it('R24: queued requests get the refresh failure on their own request', function() {
            this.api.records('read', 'Accounts', null, null, this.cb);
            this.xhr.requests[0].respond(401, json, invalidGrant);
            this.xhr.requests[1].respond(500, json, JSON.stringify({error: 'fatal_error'}));

            let reported = this.cb.error.getCall(0).args[0];
            expect(reported.status).toBe(500);
            expect(reported.code).toBe('fatal_error');
            expect(reported instanceof Api.HttpError).toBe(true);
            expect(reported.request.params.url).toBe('/rest/v10/Accounts');
            expect(reported.request.xhr.status).toBe(500);
        });

        it('R25: a malformed Retry-After is no hint', function() {
            this.api.login(null, {refresh: true}, this.cb);
            this.xhr.requests[0].respond(503, headers({'Retry-After': '1.5'}), JSON.stringify({error: 'maintenance'}));

            sinon.assert.calledOnce(this.cb.error);
            this.clock.tick(60000);
            expect(this.xhr.requests.length).toBe(1);
        });

        it('R28: jitter still spreads retries at the 60 s cap', function() {
            Math.random.returns(1);
            let api = Api.createInstance({serverUrl: '/rest/v10', keyValueStore: this.storage});
            api.login(null, {refresh: true}, this.cb);
            this.xhr.requests[0].respond(503, headers({'Retry-After': '120'}), qrrBody);

            this.clock.tick(45000);
            expect(this.xhr.requests.length).toBe(2);
        });

        it('R30: a request finishing during the wait still gets its complete callback', function() {
            this.api.records('read', 'Accounts', null, null, this.cb);
            this.xhr.requests[0].respond(401, json, invalidGrant);
            this.xhr.requests[1].respond(503, headers({'Retry-After': '10'}), qrrBody);

            let other = {complete: sinon.spy()};
            this.api.call('read', '/rest/v10/ping', null, other);
            _.last(this.xhr.requests).respond(200, json, '"pong"');
            sinon.assert.calledOnce(other.complete);
        });

        it('R31: Retry-After equal to the cap is not retried early', function() {
            Math.random.returns(1);
            this.api.login(null, {refresh: true}, this.cb);
            this.xhr.requests[0].respond(503, headers({'Retry-After': '60'}), qrrBody);

            this.clock.tick(89999);
            expect(this.xhr.requests.length).toBe(1);
            this.clock.tick(1);
            expect(this.xhr.requests.length).toBe(2);
        });

        it('R32: a refresh attempt aborted from outside ends the refresh', function() {
            this.api.records('read', 'Accounts', null, null, this.cb);
            this.xhr.requests[0].respond(401, json, invalidGrant);
            this.xhr.requests[1].respond(503, headers({'Retry-After': '1'}), qrrBody);
            this.clock.tick(1000);

            let api = this.api;
            let uid = _.find(_.range(0, 200), function(id) {
                let r = api.getRequest(id);
                return r && /oauth2\/token/.test(r.params.url);
            });
            expect(uid).toBeDefined();
            api.abortRequest(uid);

            expect(this.api.needQueue('/rest/v10/Bugs')).toBe(false);
            sinon.assert.calledOnce(this.cb.complete);
            sinon.assert.calledWith(this.cb.error, sinon.match({textStatus: 'abort'}));
        });

        describe('lead review r3 and gate 2026-11-30', function() {
            let waitingFollower = function(test) {
                window.crosstab = fakeCrosstab(false);
                let api = Api.createInstance({serverUrl: '/rest/v10', keyValueStore: test.storage});
                api.setRefreshTokenSuccessCallback(function(c) {
                    c();
                });
                api.records('read', 'Accounts', null, null, test.cb);
                test.xhr.requests[0].respond(401, json, invalidGrant);
                return api;
            };

            _.each([
                [400, invalidGrant],
                [200, JSON.stringify({access_token: 'a2', refresh_token: 'r2'})],
            ], function(c) {
                it('R59: a refresh ended by a sign-out elsewhere (answered ' + c[0] + ') completes once', function() {
                    let cbs = {success: sinon.spy(), error: sinon.spy(), complete: sinon.spy()};
                    this.storage.get.withArgs('AuthRefreshToken').returns('admin');
                    this.api.login(null, {refresh: true, refresh_token: 'admin'}, cbs);
                    this.storage.get.withArgs('AuthRefreshToken').returns(null);
                    tokenRequests(this.xhr)[0].respond(c[0], json, c[1]);
                    sinon.assert.calledOnce(cbs.error);
                    sinon.assert.calledOnce(cbs.complete);
                });
            });

            it('R60: a follower whose queued error handler resets auth gets one error, not a second abort', function() {
                let api;
                let self = this;
                this.cb.error = sinon.spy(function() {
                    api.resetAuth();
                });
                api = waitingFollower(this);
                window.crosstab.emit('auth:refresh:complete', 'error');
                window.crosstab.emit('auth:refresh:complete', 'complete');
                sinon.assert.calledOnce(self.cb.error);
                sinon.assert.calledOnce(self.cb.complete);
            });

            it('R64: a refresh whose error callback throws still completes', function() {
                let cbs = {success: sinon.spy(), complete: sinon.spy(), error: sinon.spy(function() {
                    throw new Error('app handler');
                })};
                this.storage.get.withArgs('AuthRefreshToken').returns('admin');
                this.api.login(null, {refresh: true, refresh_token: 'admin'}, cbs);
                this.storage.get.withArgs('AuthRefreshToken').returns(null);
                try {
                    tokenRequests(this.xhr)[0].respond(400, json, invalidGrant);
                } catch (e) {}
                sinon.assert.calledOnce(cbs.error);
                sinon.assert.calledOnce(cbs.complete);
            });

            it('G1: a follower queue failed while its own refresh runs does not leave the tab refreshing', function() {
                let api = waitingFollower(this);
                api.login(null, {refresh: true, refresh_token: 'admin'}, {});
                window.crosstab.emit('auth:refresh:complete', 'error');
                window.crosstab.emit('auth:refresh:complete', 'complete');
                _.last(tokenRequests(this.xhr)).respond(200, json,
                    JSON.stringify({access_token: 'a2', refresh_token: 'r2', download_token: 'd2'}));
                expect(api.needQueue('/rest/v10/Bugs')).toBe(false);
            });

            it('G3: logout revokes even when a pending refresh\'s error handler throws', function() {
                this.storage.get.withArgs('AuthRefreshToken').returns('admin');
                this.api.login(null, {refresh: true}, {error: function() {
                    throw new Error('app handler');
                }});
                tokenRequests(this.xhr)[0].respond(503, headers({'Retry-After': '10'}), qrrBody);
                let before = this.xhr.requests.length;
                let api = this.api;
                expect(function() {
                    api.logout({});
                }).not.toThrow();
                expect(_.some(this.xhr.requests.slice(before), function(r) {
                    return /oauth2\/logout/.test(r.url);
                })).toBe(true);
            });

            it('G4: a late stale refresh success does not abort a newer refresh\'s queue', function() {
                window.crosstab = fakeCrosstab(true);
                window.crosstab.supported = false;
                let tokens = {AuthAccessToken: 'a1', AuthRefreshToken: 'r1'};
                this.storage.set = sinon.spy(function(k, v) {
                    tokens[k] = v;
                });
                this.storage.get = sinon.spy(function(k) {
                    return tokens[k];
                });
                let api = Api.createInstance({serverUrl: '/rest/v10', keyValueStore: this.storage});
                let later = [];
                api.setRefreshTokenSuccessCallback(function(c) {
                    later.push(c);
                });
                api.records('read', 'Accounts', null, null, {});
                _.last(this.xhr.requests).respond(401, json, invalidGrant);
                _.last(tokenRequests(this.xhr)).respond(200, json,
                    JSON.stringify({access_token: 'a2', refresh_token: 'r2', download_token: 'd2'}));
                // A's app callback is still pending; another request 401s.
                let cbB = {success: sinon.spy(), error: sinon.spy(), complete: sinon.spy()};
                api.records('read', 'Bugs', null, null, cbB);
                _.last(this.xhr.requests).respond(401, json, invalidGrant);
                _.last(tokenRequests(this.xhr)).respond(200, json,
                    JSON.stringify({access_token: 'a3', refresh_token: 'r3', download_token: 'd3'}));
                expect(later.length).toBe(2);
                later[0]();
                later[1]();
                sinon.assert.notCalled(cbB.error);
                expect(_.filter(this.xhr.requests, function(r) {
                    return r.url === '/rest/v10/Bugs';
                }).length).toBe(2);
            });

            it('R65: a follower whose queued error handler throws on logout still cancels its own refresh', function() {
                this.cb.error = sinon.spy(function() {
                    throw new Error('app handler');
                });
                let api = waitingFollower(this);
                api.login(null, {refresh: true, refresh_token: 'admin'}, {});
                let own = tokenRequests(this.xhr)[0];
                try {
                    api.logout({});
                } catch (e) {}
                expect(own.aborted).toBe(true);
            });

            it('R66: a follower logout still revokes and finishes when a queued error handler throws', function() {
                this.cb.error = sinon.spy(function() {
                    throw new Error('app handler');
                });
                let api = waitingFollower(this);
                let before = this.xhr.requests.length;
                expect(function() {
                    api.logout({});
                }).not.toThrow();
                expect(_.some(this.xhr.requests.slice(before), function(r) {
                    return /oauth2\/logout/.test(r.url);
                })).toBe(true);
            });

            _.each([
                [400, invalidGrant],
                [200, JSON.stringify({access_token: 'a2', refresh_token: 'r2'})],
            ], function(c) {
                it('R56: a sign-out in another tab during an attempt answered ' + c[0] +
                    ' ends as 401 invalid_grant', function() {
                    this.api.records('read', 'Accounts', null, null, this.cb);
                    this.xhr.requests[0].respond(401, json, invalidGrant);
                    this.storage.get.withArgs('AuthRefreshToken').returns(null);
                    tokenRequests(this.xhr)[0].respond(c[0], json, c[1]);
                    sinon.assert.calledOnce(this.cb.error);
                    sinon.assert.calledWith(this.cb.error, sinon.match({status: 401, code: 'invalid_grant'}));
                    sinon.assert.calledOnce(this.cb.complete);
                    sinon.assert.neverCalledWith(this.storage.set, 'AuthRefreshToken', 'r2');
                });
            });

            it('R47: a refused refresh after another tab replaced the token cancels, keeping that token', function() {
                this.api.records('read', 'Accounts', null, null, this.cb);
                this.xhr.requests[0].respond(401, json, invalidGrant);
                this.storage.get.withArgs('AuthRefreshToken').returns('NEW');
                tokenRequests(this.xhr)[0].respond(400, json, invalidGrant);
                sinon.assert.notCalled(this.cutSpy);
                sinon.assert.calledOnce(this.cb.error);
                sinon.assert.calledWith(this.cb.error, sinon.match({textStatus: 'abort'}));
                sinon.assert.calledOnce(this.cb.complete);
            });

            it('R50: jitter still spreads a Retry-After at or just under the cap, never earlier than it', function() {
                let err = function(s) {
                    return {request: {xhr: {getResponseHeader: function() {
                        return s;
                    }}}};
                };
                Math.random.returns(1);
                expect(this.api.refreshRetryDelay(err('60'))).toBe(90000);
                expect(this.api.refreshRetryDelay(err('50'))).toBe(75000);
                Math.random.returns(0);
                expect(this.api.refreshRetryDelay(err('60'))).toBe(60000);
                expect(this.api.refreshRetryDelay(err('50'))).toBe(50000);
            });

            it('K5: invalid refreshRetry values keep the defaults; no wait under 1 s', function() {
                let noHint = {request: {xhr: {getResponseHeader: function() {
                    return null;
                }}}};
                let make = function(cfg) {
                    return Api.createInstance({serverUrl: '/rest/v10', refreshRetry: cfg});
                };
                Math.random.returns(0);
                expect(make({maxDelay: undefined}).refreshRetryDelay(noHint)).toBe(5000);
                expect(make({maxDelay: 0}).refreshRetryDelay(noHint)).toBe(5000);
                expect(make({maxDelay: -5, defaultDelay: 'x'}).refreshRetryDelay(noHint)).toBe(5000);
                expect(make({defaultDelay: 10}).refreshRetryDelay(noHint)).toBe(1000);
                Math.random.returns(1);
                expect(make({jitter: -3}).refreshRetryDelay(noHint)).toBe(7500);
                expect(make({jitter: 7}).refreshRetryDelay(noHint)).toBe(7500);
                expect(make({jitter: 0}).refreshRetryDelay(noHint)).toBe(5000);
                let overCap = {request: {xhr: {getResponseHeader: function() {
                    return '120';
                }}}};
                expect(make({maxDelay: 1000, jitter: 1}).refreshRetryDelay(overCap)).toBe(1000);
            });
        });

        describe('cross-tab master outcomes', function() {
            beforeEach(function() {
                window.crosstab = fakeCrosstab(true);
                this.ctApi = Api.createInstance({serverUrl: '/rest/v10', keyValueStore: this.storage});
                this.ctApi.setRefreshTokenSuccessCallback(function(c) {
                    c();
                });
                this.ctApi.records('read', 'Accounts', null, null, this.cb);
                this.xhr.requests[0].respond(401, json, invalidGrant);
            });

            it('R17: the master retries a 429 carrying Retry-After; followers keep waiting', function() {
                tokenRequests(this.xhr)[0].respond(429, headers({'Retry-After': '2'}), JSON.stringify({error: 'x'}));
                sinon.assert.notCalled(this.cb.error);
                this.clock.tick(2000);
                expect(tokenRequests(this.xhr).length).toBe(2);
            });

            it('R18: past the budget the master aborts its queue once, keeping tokens (no 401)', function() {
                for (let i = 0; i < 20; i++) {
                    let pending = _.find(tokenRequests(this.xhr), function(r) {
                        return r.readyState !== 4;
                    });
                    if (!pending) {
                        break;
                    }
                    pending.respond(503, headers({'Retry-After': '60'}), qrrBody);
                    this.clock.tick(60000);
                }
                expect(tokenRequests(this.xhr).length).toBe(6);
                sinon.assert.calledOnce(this.cb.error);
                // Tokens still stored: the queue is aborted, not failed with
                // the 401 that would make the app reset every tab (K1).
                sinon.assert.calledWith(this.cb.error, sinon.match({status: 0}));
                expect(_.pluck(_.filter(window.crosstab.sent, function(m) {
                    return m[0] === 'auth:refresh:complete';
                }), 1)).toEqual(['error', 'complete']);
                sinon.assert.calledOnce(this.cb.complete);
                sinon.assert.notCalled(this.cutSpy);
            });

            it('L1: a sign-out in the master during a retry reaches the queue as the 401', function() {
                let cut = this.cutSpy;
                this.storage.get.withArgs('AuthRefreshToken').callsFake(function() {
                    return cut.called ? undefined : 'qwe';
                });
                tokenRequests(this.xhr)[0].respond(503, headers({'Retry-After': '10'}), qrrBody);
                this.ctApi.logout({});
                sinon.assert.calledOnce(this.cb.error);
                sinon.assert.calledWith(this.cb.error, sinon.match({status: 401}));
                // The logout still carries the tokens, so the server revokes them.
                let logoutReq = _.find(this.xhr.requests, function(r) {
                    return r.url.indexOf('oauth2/logout') !== -1;
                });
                expect(logoutReq.requestHeaders['OAuth-Token']).toBe('xyz');
            });

            it('R19: the master getting invalid_grant signs followers out without retry', function() {
                let cut = this.cutSpy;
                this.storage.get.withArgs('AuthRefreshToken').callsFake(function() {
                    return cut.called ? undefined : 'qwe';
                });
                tokenRequests(this.xhr)[0].respond(400, json, invalidGrant);
                sinon.assert.called(this.cutSpy);
                sinon.assert.calledOnce(this.cb.error);
                sinon.assert.calledWith(this.cb.error, sinon.match({code: 'invalid_grant'}));
                this.clock.tick(60000);
                expect(tokenRequests(this.xhr).length).toBe(1);
            });

        });

        describe('cross-tab unchanged from 9c8fcd8', function() {
            let tokens = JSON.stringify({access_token: 'a2', refresh_token: 'r2', download_token: 'd2'});
            let legacySent = function(ct) {
                return _.pluck(_.filter(ct.sent, function(m) {
                    return m[0] === 'auth:refresh:complete';
                }), 1);
            };
            let otherSent = function(ct) {
                return _.filter(ct.sent, function(m) {
                    return m[0] !== 'auth:refresh:complete';
                });
            };
            let master = function(test) {
                window.crosstab = fakeCrosstab(true);
                let api = Api.createInstance({serverUrl: '/rest/v10', keyValueStore: test.storage});
                window.crosstab.emit('auth:refresh');
                return api;
            };
            let follower = function(test) {
                window.crosstab = fakeCrosstab(false);
                let api = Api.createInstance({serverUrl: '/rest/v10', keyValueStore: test.storage});
                api.setRefreshTokenSuccessCallback(function(c) {
                    c();
                });
                api.records('read', 'Accounts', null, null, test.cb);
                test.xhr.requests[0].respond(401, json, invalidGrant);
                return api;
            };

            it('P1: the master broadcasts success, complete and nothing else on a refresh', function() {
                master(this);
                tokenRequests(this.xhr)[0].respond(200, json, tokens);
                expect(legacySent(window.crosstab)).toEqual(['success', 'complete']);
                expect(otherSent(window.crosstab)).toEqual([]);
            });

            it('P2: the master broadcasts error, complete on invalid_grant', function() {
                master(this);
                tokenRequests(this.xhr)[0].respond(400, json, invalidGrant);
                expect(legacySent(window.crosstab)).toEqual(['error', 'complete']);
                expect(otherSent(window.crosstab)).toEqual([]);
            });

            it('P3: a follower asks with a bare auth:refresh and adds only the legacy listener', function() {
                follower(this);
                expect(window.crosstab.masterSent).toEqual([['auth:refresh', undefined]]);
                expect(window.crosstab.count('auth:refresh:complete')).toBe(1);
                expect(window.crosstab.count('auth:refresh:result')).toBe(0);
                expect(window.crosstab.count('tabPromoted')).toBe(0);
            });

            it('P4: a follower replays its queue on legacy success, complete', function() {
                follower(this);
                window.crosstab.emit('auth:refresh:complete', 'success');
                window.crosstab.emit('auth:refresh:complete', 'complete');
                let replay = _.last(this.xhr.requests);
                expect(replay.url).toBe('/rest/v10/Accounts');
                replay.respond(200, json, '{}');
                sinon.assert.calledOnce(this.cb.success);
                sinon.assert.calledOnce(this.cb.complete);
                // Removed once the emit is over, not mid-emit.
                this.clock.tick(0);
                expect(window.crosstab.count('auth:refresh:complete')).toBe(0);
            });

            it('P5: a follower gets its 401 on legacy error, complete once the master cleared the tokens', function() {
                follower(this);
                this.storage.get.withArgs('AuthRefreshToken').returns(undefined);
                window.crosstab.emit('auth:refresh:complete', 'error');
                window.crosstab.emit('auth:refresh:complete', 'complete');
                sinon.assert.calledOnce(this.cb.error);
                sinon.assert.calledWith(this.cb.error, sinon.match({status: 401}));
                sinon.assert.calledOnce(this.cb.complete);
                // Removed once the emit is over, not mid-emit.
                this.clock.tick(0);
                expect(window.crosstab.count('auth:refresh:complete')).toBe(0);
            });

            it('P6: a refused master refresh past the budget leaves the follower not stuck', function() {
                let api = follower(this);
                // The master retried for its whole budget, then gave up.
                this.clock.tick(400000);
                window.crosstab.emit('auth:refresh:complete', 'error');
                window.crosstab.emit('auth:refresh:complete', 'complete');
                sinon.assert.calledOnce(this.cb.error);
                sinon.assert.calledOnce(this.cb.complete);
                // Not stuck: the next 401 asks the master again.
                api.records('read', 'Bugs', null, null, {});
                _.last(this.xhr.requests).respond(401, json, invalidGrant);
                expect(window.crosstab.masterSent.length).toBe(2);
            });

            it('P7: a master refresh retried after a 503 broadcasts only success, complete', function() {
                master(this);
                tokenRequests(this.xhr)[0].respond(503, headers({'Retry-After': '10'}), qrrBody);
                expect(legacySent(window.crosstab)).toEqual([]);
                this.clock.tick(20000);
                _.last(tokenRequests(this.xhr)).respond(200, json, tokens);
                expect(legacySent(window.crosstab)).toEqual(['success', 'complete']);
                expect(otherSent(window.crosstab)).toEqual([]);
            });

            it('P8: a master refresh refused past the budget broadcasts only error, complete', function() {
                master(this);
                for (let i = 0; i < 20 && legacySent(window.crosstab).length === 0; i++) {
                    _.last(tokenRequests(this.xhr)).respond(503, headers({'Retry-After': '60'}), qrrBody);
                    this.clock.tick(70000);
                }
                expect(legacySent(window.crosstab)).toEqual(['error', 'complete']);
                expect(otherSent(window.crosstab)).toEqual([]);
            });

            it('P9: a master retry cancelled by sign-out broadcasts only error, complete', function() {
                let api = master(this);
                tokenRequests(this.xhr)[0].respond(503, headers({'Retry-After': '10'}), qrrBody);
                api.logout({});
                expect(legacySent(window.crosstab)).toEqual(['error', 'complete']);
                expect(otherSent(window.crosstab)).toEqual([]);
            });

            it('P10: a follower ignores a status 9c8fcd8 does not know', function() {
                follower(this);
                window.crosstab.emit('auth:refresh:complete', 'cancel');
                sinon.assert.notCalled(this.cb.error);
                this.storage.get.withArgs('AuthRefreshToken').returns(undefined);
                window.crosstab.emit('auth:refresh:complete', 'error');
                window.crosstab.emit('auth:refresh:complete', 'complete');
                sinon.assert.calledOnce(this.cb.error);
                sinon.assert.calledWith(this.cb.error, sinon.match({status: 401}));
                sinon.assert.calledOnce(this.cb.complete);
            });

            it('XR1: a BWC auth failure mid-wait, then the master answers before any cap', function() {
                let api = follower(this);
                // Sidecar opens a BWC page: oauth2/bwc/login with the expired
                // access token fails and waits in the queue (QA-6c).
                api.call('create', '/rest/v10/oauth2/bwc/login', {}, {});
                _.last(this.xhr.requests).respond(401, json, invalidGrant);
                this.clock.tick(1000);
                let cb2 = {success: sinon.spy(), error: sinon.spy(), complete: sinon.spy()};
                api.records('read', 'Bugs', null, null, cb2);
                _.last(this.xhr.requests).respond(401, json, invalidGrant);
                let before = this.xhr.requests.length;
                // The master's run 1 (it ignored the second ask) succeeds.
                window.crosstab.emit('auth:refresh:complete', 'success');
                window.crosstab.emit('auth:refresh:complete', 'complete');
                let replays = _.pluck(this.xhr.requests.slice(before), 'url');
                expect(replays).toEqual(['/rest/v10/Accounts', '/rest/v10/oauth2/bwc/login', '/rest/v10/Bugs']);
                expect(api.refreshingToken('/rest/v10/oauth2/token')).toBe(false);
                // A later 401 must still start a refresh.
                api.records('read', 'Cases', null, null, {});
                _.last(this.xhr.requests).respond(401, json, invalidGrant);
                expect(window.crosstab.masterSent.length).toBe(2);
            });

            it('XR2: an earlier run\'s complete does not settle a wait started after its success', function() {
                let api = follower(this);
                let cb2 = {success: sinon.spy(), error: sinon.spy(), complete: sinon.spy()};
                api.records('read', 'Bugs', null, null, cb2);
                let bugs = _.last(this.xhr.requests);
                window.crosstab.emit('auth:refresh:complete', 'success');
                // Bugs was sent with the old token before the answer came.
                bugs.respond(401, json, invalidGrant);
                expect(window.crosstab.masterSent.length).toBe(2);
                window.crosstab.emit('auth:refresh:complete', 'complete');
                sinon.assert.notCalled(cb2.complete);
                window.crosstab.emit('auth:refresh:complete', 'success');
                window.crosstab.emit('auth:refresh:complete', 'complete');
                expect(_.last(this.xhr.requests).url).toContain('Bugs');
                expect(_.last(this.xhr.requests).readyState).not.toBe(4);
                expect(api.refreshingToken('/rest/v10/oauth2/token')).toBe(false);
            });

            it('K1: a legacy error with the tokens still stored aborts the queue, no 401', function() {
                follower(this);
                // The master kept the tokens (refused past the budget, or
                // cancelled after a rotation): storage still holds one.
                window.crosstab.emit('auth:refresh:complete', 'error');
                window.crosstab.emit('auth:refresh:complete', 'complete');
                sinon.assert.calledOnce(this.cb.error);
                sinon.assert.calledWith(this.cb.error, sinon.match({status: 0}));
                sinon.assert.calledOnce(this.cb.complete);
                sinon.assert.notCalled(this.cutSpy);
            });

            it('K2: a legacy error after the master cleared the tokens is the 401 (control)', function() {
                follower(this);
                this.storage.get.withArgs('AuthRefreshToken').returns(undefined);
                window.crosstab.emit('auth:refresh:complete', 'error');
                window.crosstab.emit('auth:refresh:complete', 'complete');
                sinon.assert.calledOnce(this.cb.error);
                sinon.assert.calledWith(this.cb.error, sinon.match({status: 401}));
                sinon.assert.calledOnce(this.cb.complete);
            });

            it('K3: a follower whose master never answers asks once more, then settles', function() {
                let api = follower(this);
                this.clock.tick(300000 + 2 * 60000);
                // Tokens still stored: ask again (QA-6d) instead of aborting.
                sinon.assert.notCalled(this.cb.error);
                expect(window.crosstab.masterSent.length).toBe(2);
                this.clock.tick(300000 + 2 * 60000);
                sinon.assert.calledOnce(this.cb.error);
                sinon.assert.calledWith(this.cb.error, sinon.match({status: 0}));
                sinon.assert.calledOnce(this.cb.complete);
                expect(window.crosstab.count('auth:refresh:complete')).toBe(0);
                // Not stuck: the next 401 asks again.
                api.records('read', 'Bugs', null, null, {});
                _.last(this.xhr.requests).respond(401, json, invalidGrant);
                expect(window.crosstab.masterSent.length).toBe(3);
            });

            it('K3b: the second ask answered settles the queue with the new token', function() {
                follower(this);
                this.clock.tick(300000 + 2 * 60000);
                let before = this.xhr.requests.length;
                window.crosstab.emit('auth:refresh:complete', 'success');
                window.crosstab.emit('auth:refresh:complete', 'complete');
                sinon.assert.notCalled(this.cb.error);
                expect(_.pluck(this.xhr.requests.slice(before), 'url')).toEqual(['/rest/v10/Accounts']);
                _.last(this.xhr.requests).respond(200, json, '{}');
                sinon.assert.calledOnce(this.cb.success);
                this.clock.tick(300000 + 2 * 60000);
                sinon.assert.notCalled(this.cb.error);
                expect(window.crosstab.masterSent.length).toBe(2);
            });

            it('K3c: with the tokens gone the cap does not ask again', function() {
                follower(this);
                this.storage.get.withArgs('AuthRefreshToken').returns(undefined);
                this.clock.tick(300000 + 2 * 60000);
                expect(window.crosstab.masterSent.length).toBe(1);
                sinon.assert.calledOnce(this.cb.error);
            });

            it('K4: a follower promoted to master while it waits asks itself to refresh', function() {
                follower(this);
                expect(window.crosstab.count('becomeMaster')).toBe(1);
                window.crosstab.emit('becomeMaster');
                expect(window.crosstab.masterSent.length).toBe(2);
                window.crosstab.emit('auth:refresh:complete', 'success');
                window.crosstab.emit('auth:refresh:complete', 'complete');
                expect(window.crosstab.count('becomeMaster')).toBe(0);
                window.crosstab.emit('becomeMaster');
                expect(window.crosstab.masterSent.length).toBe(2);
            });

            it('K4b: the promoted tab sends the refresh itself and replays its queue (QA-6d)', function() {
                let ct = window.crosstab = fakeCrosstab(false);
                let api = Api.createInstance({serverUrl: '/rest/v10', keyValueStore: this.storage});
                api.setRefreshTokenSuccessCallback(function(c) {
                    c();
                });
                api.records('read', 'Accounts', null, null, this.cb);
                this.xhr.requests[0].respond(401, json, invalidGrant);
                expect(tokenRequests(this.xhr).length).toBe(0);
                // Now master: broadcastMaster reaches this tab's own listener.
                ct.broadcastMaster = function(e, d) {
                    ct.masterSent.push([e, d]);
                    ct.emit(e, d);
                };
                ct.emit('becomeMaster');
                expect(tokenRequests(this.xhr).length).toBe(1);
                _.last(tokenRequests(this.xhr)).respond(200, json, tokens);
                let replay = _.last(this.xhr.requests);
                expect(replay.url).toBe('/rest/v10/Accounts');
                replay.respond(200, json, '{}');
                sinon.assert.calledOnce(this.cb.success);
                sinon.assert.notCalled(this.cb.error);
                expect(ct.count('becomeMaster')).toBe(0);
            });

            it('K4c: a promotion after the wait was cancelled asks nothing', function() {
                let api = follower(this);
                api.logout({});
                window.crosstab.emit('becomeMaster');
                expect(window.crosstab.masterSent.length).toBe(1);
            });

            it('QA14: a follower finishing impersonation releases its wait at once', function() {
                let api = follower(this);
                // finish-impersonation: logout, then the admin's refresh and BWC login.
                api.logout({});
                sinon.assert.calledOnce(this.cb.error);
                sinon.assert.calledWith(this.cb.error, sinon.match({textStatus: 'abort'}));
                expect(api.refreshingToken('/rest/v10/oauth2/token')).toBe(false);
                expect(window.crosstab.count('auth:refresh:complete')).toBe(0);
                api.login(null, {refresh: true, refresh_token: 'admin'}, {});
                _.last(tokenRequests(this.xhr)).respond(200, json, tokens);
                let bwc = {success: sinon.spy()};
                api.call('create', '/rest/v10/oauth2/bwc/login', {}, bwc);
                expect(_.last(this.xhr.requests).url).toContain('oauth2/bwc/login');
                _.last(this.xhr.requests).respond(200, json, '{}');
                sinon.assert.calledOnce(bwc.success);
                // The master's late answer settles nothing again.
                window.crosstab.emit('auth:refresh:complete', 'success');
                window.crosstab.emit('auth:refresh:complete', 'complete');
                sinon.assert.calledOnce(this.cb.error);
                expect(_.filter(this.xhr.requests, function(r) {
                    return r.url === '/rest/v10/Accounts';
                }).length).toBe(1);
            });

            it('XR3: a failed BWC login mid-wait never reaches the default error handler', function() {
                let api = follower(this);
                let handler = sinon.spy();
                api.defaultErrorHandler = handler;
                api.call('create', '/rest/v10/oauth2/bwc/login', {}, {});
                _.last(this.xhr.requests).respond(401, json, invalidGrant);
                sinon.assert.notCalled(handler);
                expect(api.refreshingToken('/rest/v10/oauth2/token')).toBe(true);
                expect(api.needQueue('/rest/v10/oauth2/token')).toBe(false);
                expect(api.needQueue('/rest/v10/oauth2/logout')).toBe(false);
                expect(api.needQueue('/rest/v10/oauth2/sudo/jim')).toBe(true);
            });

            it('K4: an answered follower is not settled again at the cap', function() {
                follower(this);
                window.crosstab.emit('auth:refresh:complete', 'success');
                window.crosstab.emit('auth:refresh:complete', 'complete');
                _.last(this.xhr.requests).respond(200, json, '{}');
                this.clock.tick(300000 + 2 * 60000);
                sinon.assert.notCalled(this.cb.error);
            });

            it('L2: a stale cap timer leaves a later refresh in the same tab alone', function() {
                let api = follower(this);
                // Refresh 1's flag is cleared without its answer (as onError
                // does for a failing sudo/BWC auth request).
                api.setRefreshingToken(false);
                this.clock.tick(200000);
                let cb2 = {success: sinon.spy(), error: sinon.spy(), complete: sinon.spy()};
                api.records('read', 'Bugs', null, null, cb2);
                _.last(this.xhr.requests).respond(401, json, invalidGrant);
                expect(window.crosstab.masterSent.length).toBe(2);
                // Refresh 1's cap passes; refresh 2 is still waiting.
                this.clock.tick(300000 + 2 * 60000 - 200000);
                sinon.assert.notCalled(cb2.error);
                window.crosstab.emit('auth:refresh:complete', 'success');
                window.crosstab.emit('auth:refresh:complete', 'complete');
                let replay = _.last(this.xhr.requests);
                expect(replay.url).toContain('Bugs');
                expect(replay.readyState).not.toBe(4);
            });

            it('P11: a follower request queued after an ignored cancel settles on the next error', function() {
                let api = follower(this);
                // The master closed after 'cancel': no error, complete follow.
                window.crosstab.emit('auth:refresh:complete', 'cancel');
                this.clock.tick(0);
                let cb2 = {success: sinon.spy(), error: sinon.spy(), complete: sinon.spy()};
                api.records('read', 'Bugs', null, null, cb2);
                _.last(this.xhr.requests).respond(401, json, invalidGrant);
                window.crosstab.emit('auth:refresh:complete', 'error');
                window.crosstab.emit('auth:refresh:complete', 'complete');
                sinon.assert.calledOnce(cb2.error);
                sinon.assert.calledOnce(cb2.complete);
            });
        });

        describe('single-tab session binding', function() {
            let tokens = JSON.stringify({access_token: 'a2', refresh_token: 'r2', download_token: 'd2'});
            let replaysOf = function(xhr, url) {
                return _.filter(xhr.requests, function(r) {
                    return r.url === url;
                });
            };

            it('CC1b: a dropped deferred replay settles its own requests once; a newer one replays its own',
                function() {
                    let replays = [];
                    this.api.setRefreshTokenSuccessCallback(function(c) {
                        replays.push(c);
                    });
                    this.api.records('read', 'Accounts', null, null, this.cb);
                    this.xhr.requests[0].respond(401, json, invalidGrant);
                    tokenRequests(this.xhr)[0].respond(200, json, tokens);
                    let bugs = {success: sinon.spy(), error: sinon.spy(), complete: sinon.spy()};
                    this.api.records('read', 'Bugs', null, null, bugs);
                    _.last(this.xhr.requests).respond(401, json, invalidGrant);
                    _.last(tokenRequests(this.xhr)).respond(200, json, tokens);
                    // The newer refresh replays first and drains the queue.
                    replays[1]();
                    _.each(replaysOf(this.xhr, '/rest/v10/Accounts').concat(replaysOf(this.xhr, '/rest/v10/Bugs')),
                        function(r) {
                            if (r.readyState !== 4) {
                                r.respond(200, json, '{}');
                            }
                        });
                    // A sign-in happens; the older replay callback runs late.
                    this.storage.get.withArgs('AuthAccessToken').returns('b-token');
                    replays[0]();
                    // Accounts belongs to the older refresh: dropped as aborted, once.
                    sinon.assert.calledOnce(this.cb.error);
                    sinon.assert.calledWith(this.cb.error, sinon.match({textStatus: 'abort'}));
                    sinon.assert.calledOnce(this.cb.complete);
                    sinon.assert.notCalled(bugs.error);
                    sinon.assert.calledOnce(bugs.complete);
                });

            it('EL1: a refresh diverted to external login keeps the queue until the popup posts tokens', function() {
                delete window.crosstab;
                // Earlier external-login tests leave their popup listeners.
                $(window).off('message');
                this.api.setExternalLogin(true);
                this.api.setRefreshTokenSuccessCallback(function(c) {
                    c();
                });
                this.api.records('read', 'Accounts', null, null, this.cb);
                this.xhr.requests[0].respond(401, json, invalidGrant);
                tokenRequests(this.xhr)[0].respond(401, json,
                    JSON.stringify({error: 'need_login', url: 'http://idp', platform: ''}));
                sinon.assert.notCalled(this.cb.complete);
                $(window).trigger($.Event('message', {originalEvent: {
                    origin: window.location.origin,
                    data: JSON.stringify({external_login: true, access_token: 'a2', refresh_token: 'r2'}),
                }}));
                let replays = replaysOf(this.xhr, '/rest/v10/Accounts');
                expect(replays.length).toBe(2);
                replays[1].respond(200, json, '{}');
                sinon.assert.calledOnce(this.cb.success);
                sinon.assert.calledOnce(this.cb.complete);
            });

            it('J1: a sign-in diverted to external login does not complete before the popup answers', function() {
                delete window.crosstab;
                $(window).off('message');
                this.api.setExternalLogin(true);
                this.api.login({username: 'u', password: 'p'}, null, this.cb);
                this.xhr.requests[0].respond(401, json,
                    JSON.stringify({error: 'need_login', url: 'http://idp', platform: ''}));
                sinon.assert.notCalled(this.cb.complete);
                $(window).off('message');
            });

            it('J2: a retry attempt that throws ends the refresh instead of hanging the tab', function() {
                this.api.records('read', 'Accounts', null, null, this.cb);
                this.xhr.requests[0].respond(401, json, invalidGrant);
                tokenRequests(this.xhr)[0].respond(503, headers({'Retry-After': '10'}), qrrBody);
                let ajax = sinon.stub($, 'ajax').throws(new Error('beforeSend'));
                try {
                    this.clock.tick(20000);
                } catch (e) {
                } finally {
                    ajax.restore();
                }
                try {
                    this.clock.tick(0);
                } catch (e) {}
                sinon.assert.calledOnce(this.cb.error);
                sinon.assert.calledOnce(this.cb.complete);
                expect(this.api.needQueue('/rest/v10/Bugs')).toBe(false);
            });

            it('T9s: a refresh success is not written when the stored refresh token changed mid-attempt', function() {
                this.api.records('read', 'Accounts', null, null, this.cb);
                this.xhr.requests[0].respond(401, json, invalidGrant);
                this.storage.get.withArgs('AuthRefreshToken').returns('user-b');
                tokenRequests(this.xhr)[0].respond(200, json, tokens);
                sinon.assert.neverCalledWith(this.storage.set, 'AuthAccessToken', 'a2');
                sinon.assert.calledWith(this.cb.error, sinon.match({textStatus: 'abort'}));
                expect(replaysOf(this.xhr, '/rest/v10/Accounts').length).toBe(1);
            });

            it('R40s: a queued request gets the refusal on its own request, with xhr, headers and message', function() {
                this.api.records('read', 'Accounts', null, null, this.cb);
                this.xhr.requests[0].respond(401, json, invalidGrant);
                tokenRequests(this.xhr)[0].respond(500, headers({'Retry-After': '7'}),
                    JSON.stringify({error: 'fatal_error', error_message: 'boom'}));
                let err = this.cb.error.getCall(0).args[0];
                expect(err.status).toBe(500);
                expect(err.code).toBe('fatal_error');
                expect(err.message).toBe('boom');
                expect(err.request.params.url).toBe('/rest/v10/Accounts');
                expect(err.request.xhr.getResponseHeader('Retry-After')).toBe('7');
                sinon.assert.notCalled(this.cutSpy);
            });

            it('DD1: login({refresh}) with the same token joins the refresh in flight', function() {
                let first = {success: sinon.spy()};
                let second = {success: sinon.spy()};
                this.api.login(null, {refresh: true}, first);
                this.api.login(null, {refresh: true}, second);
                expect(tokenRequests(this.xhr).length).toBe(1);
                tokenRequests(this.xhr)[0].respond(200, json, tokens);
                sinon.assert.calledOnce(first.success);
                sinon.assert.calledOnce(second.success);
            });
            it('G2: a joined caller still settles when the first caller\'s handler throws', function() {
                let first = {error: sinon.spy(function() {
                    throw new Error('app handler');
                }), complete: sinon.spy()};
                let second = {error: sinon.spy(), complete: sinon.spy()};
                this.api.login(null, {refresh: true}, first);
                this.api.login(null, {refresh: true}, second);
                expect(tokenRequests(this.xhr).length).toBe(1);
                try {
                    tokenRequests(this.xhr)[0].respond(400, json, invalidGrant);
                } catch (e) {}
                sinon.assert.calledOnce(second.error);
                sinon.assert.calledOnce(second.complete);
            });

            it('H1: a queued error handler that throws does not stop the rest of the queue failing', function() {
                let a = {error: sinon.spy(function() {
                    throw new Error('app handler');
                }), complete: sinon.spy()};
                let b = {error: sinon.spy(), complete: sinon.spy()};
                this.api.records('read', 'Accounts', null, null, a);
                this.xhr.requests[0].respond(401, json, invalidGrant);
                this.api.records('read', 'Bugs', null, null, b);
                _.last(this.xhr.requests).respond(401, json, invalidGrant);
                try {
                    tokenRequests(this.xhr)[0].respond(400, json, invalidGrant);
                } catch (e) {}
                try {
                    this.clock.tick(0);
                } catch (e) {}
                sinon.assert.calledOnce(b.error);
                sinon.assert.calledOnce(a.complete);
                sinon.assert.calledOnce(b.complete);
            });

            it('H2: a replay that throws does not leave the rest of the queue unsent', function() {
                let a = {success: sinon.spy(), error: sinon.spy(), complete: sinon.spy()};
                let b = {success: sinon.spy(), error: sinon.spy(), complete: sinon.spy()};
                this.api.records('read', 'Accounts', null, null, a);
                this.xhr.requests[0].respond(401, json, invalidGrant);
                this.api.records('read', 'Bugs', null, null, b);
                _.last(this.xhr.requests).respond(401, json, invalidGrant);
                let ajax = sinon.stub($, 'ajax');
                ajax.onFirstCall().throws(new Error('beforeSend'));
                ajax.callThrough();
                try {
                    tokenRequests(this.xhr)[0].respond(200, json, tokens);
                } finally {
                    ajax.restore();
                }
                try {
                    this.clock.tick(0);
                } catch (e) {}
                expect(_.filter(this.xhr.requests, function(r) {
                    return r.url === '/rest/v10/Bugs';
                }).length).toBe(2);
                sinon.assert.calledOnce(a.error);
                sinon.assert.calledOnce(a.complete);
            });

            it('H3: a joined caller without cancel still completes when its error throws on cancel', function() {
                let first = {};
                let second = {error: function() {
                    throw new Error('app handler');
                }, complete: sinon.spy()};
                this.api.login(null, {refresh: true}, first);
                this.api.login(null, {refresh: true}, second);
                this.api.cancelRefreshRetry();
                try {
                    this.clock.tick(0);
                } catch (e) {}
                sinon.assert.calledOnce(second.complete);
            });

            it('S1: a user switch between retry attempts cancels instead of refreshing as the new user', function() {
                this.api.records('read', 'Accounts', null, null, this.cb);
                this.xhr.requests[0].respond(401, json, invalidGrant);
                tokenRequests(this.xhr)[0].respond(503, headers({'Retry-After': '10'}), qrrBody);
                this.storage.get.withArgs('AuthRefreshToken').returns('user-b');
                this.clock.tick(20000);
                expect(tokenRequests(this.xhr).length).toBe(1);
                sinon.assert.calledWith(this.cb.error, sinon.match({textStatus: 'abort'}));
            });

            it('S2: a refresh superseding one from another session does not inherit its queue', function() {
                this.api.records('read', 'Accounts', null, null, this.cb);
                this.xhr.requests[0].respond(401, json, invalidGrant);
                this.storage.get.withArgs('AuthRefreshToken').returns('user-b');
                this.api.login(null, {refresh: true}, {});
                sinon.assert.calledWith(this.cb.error, sinon.match({textStatus: 'abort'}));
                _.last(tokenRequests(this.xhr)).respond(200, json, tokens);
                let replays = _.filter(this.xhr.requests, function(r) {
                    return r.url === '/rest/v10/Accounts';
                });
                expect(replays.length).toBe(1);
            });


            it('S4: a user switch before an async replay callback runs drops the queue', function() {
                let replay;
                this.api.setRefreshTokenSuccessCallback(function(c) {
                    replay = c;
                });
                this.api.records('read', 'Accounts', null, null, this.cb);
                this.xhr.requests[0].respond(401, json, invalidGrant);
                tokenRequests(this.xhr)[0].respond(200, json, tokens);
                this.storage.get.withArgs('AuthAccessToken').returns('b-token');
                replay();
                let replays = _.filter(this.xhr.requests, function(r) {
                    return r.url === '/rest/v10/Accounts' && r.requestHeaders['OAuth-Token'] === 'b-token';
                });
                expect(replays.length).toBe(0);
                sinon.assert.calledWith(this.cb.error, sinon.match({textStatus: 'abort'}));
                sinon.assert.calledOnce(this.cb.complete);

                // The dropped queue is gone: a later refresh replays none of it.
                let before = this.xhr.requests.length;
                this.api.records('read', 'Bugs', null, null, {});
                _.last(this.xhr.requests).respond(401, json, invalidGrant);
                _.last(tokenRequests(this.xhr)).respond(200, json, tokens);
                replay();
                let accounts = _.filter(this.xhr.requests.slice(before), function(r) {
                    return r.url === '/rest/v10/Accounts';
                });
                expect(accounts.length).toBe(0);
            });


            it('Y1: a plain refresh does not join a refresh sent with another session\'s token', function() {
                delete window.crosstab;
                let admin = {success: sinon.spy(), error: sinon.spy(), complete: sinon.spy()};
                this.api.login(null, {refresh: true, refresh_token: 'admin'}, admin);
                this.api.records('read', 'Accounts', null, null, this.cb);
                replaysOf(this.xhr, '/rest/v10/Accounts')[0].respond(401, json, invalidGrant);
                expect(tokenRequests(this.xhr).length).toBe(1);
                expect(tokenRequests(this.xhr)[0].aborted).toBeFalsy();
                sinon.assert.calledWith(this.cb.error, sinon.match({textStatus: 'abort'}));
                tokenRequests(this.xhr)[0].respond(200, json, tokens);
                sinon.assert.calledOnce(admin.success);
                expect(replaysOf(this.xhr, '/rest/v10/Accounts').length).toBe(1);
            });


            it('Y2: a refresh diverted to external login ends its chain', function() {
                delete window.crosstab;
                this.api.setExternalLogin(true);
                this.api.records('read', 'Accounts', null, null, this.cb);
                this.xhr.requests[0].respond(401, json, invalidGrant);
                tokenRequests(this.xhr)[0].respond(401, json,
                    JSON.stringify({error: 'need_login', url: 'http://idp', platform: ''}));
                this.api.login(null, {refresh: true}, {});
                expect(tokenRequests(this.xhr).length).toBe(2);
            });

            it('Y3: login({refresh}) joining a refresh between retries returns a request', function() {
                delete window.crosstab;
                this.api.records('read', 'Accounts', null, null, this.cb);
                this.xhr.requests[0].respond(401, json, invalidGrant);
                tokenRequests(this.xhr)[0].respond(503, headers({'Retry-After': '10'}), qrrBody);
                let joined = this.api.login(null, {refresh: true}, {});
                expect(joined).not.toBeNull();
                expect(joined.uid).toBeDefined();
            });


            it('V1: a refresh with a caller-given token of another session does not take over the queue', function() {
                delete window.crosstab;
                this.api.records('read', 'Accounts', null, null, this.cb);
                this.xhr.requests[0].respond(401, json, invalidGrant);
                tokenRequests(this.xhr)[0].respond(503, headers({'Retry-After': '10'}), qrrBody);
                // finish-impersonation: the admin's token; the impersonated one is stored.
                this.api.login(null, {refresh: true, refresh_token: 'admin'}, {});
                sinon.assert.calledWith(this.cb.error, sinon.match({textStatus: 'abort'}));
                _.last(tokenRequests(this.xhr)).respond(200, json, tokens);
                expect(replaysOf(this.xhr, '/rest/v10/Accounts').length).toBe(1);
            });


        });

        it('R39: each queued request gets the refresh failure on its own request', function() {
            let bugs = {success: sinon.spy(), error: sinon.spy(), complete: sinon.spy()};
            this.api.records('read', 'Accounts', null, null, this.cb);
            this.xhr.requests[0].respond(401, json, invalidGrant);
            this.api.records('read', 'Bugs', null, null, bugs);
            _.last(this.xhr.requests).respond(401, json, invalidGrant);
            tokenRequests(this.xhr)[0].respond(500, json, JSON.stringify({error: 'fatal_error'}));

            expect(this.cb.error.getCall(0).args[0].request.params.url).toBe('/rest/v10/Accounts');
            expect(bugs.error.getCall(0).args[0].request.params.url).toBe('/rest/v10/Bugs');
        });

        it('R42: a replay rejected again does not cancel a second refresh in progress', function() {
            window.crosstab = fakeCrosstab(true);
            let api = Api.createInstance({serverUrl: '/rest/v10', keyValueStore: this.storage});
            api.setRefreshTokenSuccessCallback(function(c) {
                c();
            });
            api.records('read', 'Accounts', null, null, this.cb);
            this.xhr.requests[0].respond(401, json, invalidGrant);
            tokenRequests(this.xhr)[0].respond(200, json,
                JSON.stringify({access_token: 'a2', refresh_token: 'r2', download_token: 'd2'}));
            let replay = _.last(this.xhr.requests);
            // Another request starts a second refresh before the replay answers.
            api.records('read', 'Bugs', null, null, {});
            _.last(this.xhr.requests).respond(401, json, invalidGrant);
            _.last(tokenRequests(this.xhr)).respond(503, headers({'Retry-After': '10'}), qrrBody);
            replay.respond(401, json, invalidGrant);

            let statuses = _.map(window.crosstab.sent, function(s) {
                return s[1];
            });
            // The replay waits for the second refresh instead of ending it.
            expect(statuses).not.toContain('cancel');
            sinon.assert.notCalled(this.cb.error);
            sinon.assert.notCalled(this.cutSpy);
        });

    });

    describe('signup', function() {
        it('should register a contact', function() {
            let spy = sinon.spy(this.callbacks, 'success');
            let firstName = 'John';
            let lastName = 'Doe';
            let expectedAttributes = {
                first_name: firstName,
                last_name: lastName,
                id: '22',
            };

            this.server.respondWith(
                'POST',
                '/rest/v10/Contacts/register\\?platform=',
                [200, {'Content-Type': 'application/json'}, JSON.stringify(expectedAttributes)]
            );

            let request = this.api.signup({first_name: firstName, last_name: lastName}, {}, this.callbacks);
            this.server.respond();

            sinon.assert.calledWith(spy, expectedAttributes, request);
            spy.restore();
        });
    });

    describe('Following', function() {
        it('should subscribe or unsubscribe as appropriate', function() {
            let module = 'Accounts';
            let id = '1234';
            let spy = sinon.spy(this.callbacks, 'success');

            let data = [
                {
                    followed: true,
                    method: 'POST',
                    action: 'subscribe',
                },
                {
                    followed: false,
                    method: 'DELETE',
                    action: 'unsubscribe',
                },
            ];
            _.each(data, function(option) {
                this.server.respondWith(
                    option.method,
                    ['/rest/v10', module, id, option.action].join('/'),
                    [200, {'Content-Type': 'application/json'}, 'true']
                );

                let request = this.api.follow(module, id, option.followed, this.callbacks);
                this.server.respond();

                sinon.assert.calledWith(spy, true, request);
            }.bind(this));

            spy.restore();
        });
    });

    describe('Me API', function() {
        it('should read my information', function() {
            let spy = sinon.spy(this.callbacks, 'success');
            let myInfo = this.fixtures['/rest/v10/me'].GET.response;

            this.server.respondWith(
                'GET',
                '/rest/v10/me',
                [200, {'Content-Type': 'application/json'}, JSON.stringify(myInfo)]
            );


            let request = this.api.me('read', {}, {}, this.callbacks);
            this.server.respond();

            sinon.assert.calledWith(spy, myInfo, request);

            spy.restore();
        });
    });

    describe("HttpError", function() {

        describe('toString', function() {
            it('should display details of the error', function() {
                let error = new Api.HttpError({
                    xhr: {
                        status: 401,
                        responseText: '{"error": "forbidden", "error_message": "this is forbidden" }',
                        getResponseHeader: () => {return 'application/json'; },
                    },
                }, 'my text status', 'my error');
                expect(error.toString()).toEqual([
                    'HTTP error: 401',
                    'type: my text status',
                    'error: my error',
                    'response: {"error": "forbidden", "error_message": "this is forbidden" }',
                    'code: forbidden',
                    'message: this is forbidden',
                ].join('\n'));
            });
        });

        it("should be able properly instantiate itself", function() {
            var xhr = {
                status: 404,
                responseText: "response text",
                getResponseHeader: function() {return "application/json"; },
            };

            var error = new Api.HttpError({xhr: xhr}, "text status", "error thrown");
            expect(error.status).toEqual(404);
            expect(error.responseText).toEqual("response text");
            expect(error.textStatus).toEqual("text status");
            expect(error.errorThrown).toEqual("error thrown");
            expect(error.code).toBeUndefined();
        });

        it("should be able parse error code", function() {
            var xhr, error;
            xhr = {
                status: 401,
                responseText: JSON.stringify({"error": "invalid_grant", "error_message": "some message"}),
                getResponseHeader: function() {return "application/json"; },
            };

            error = new Api.HttpError({xhr: xhr}, "text status", "error thrown");
            expect(error.status).toEqual(401);
            expect(error.code).toEqual("invalid_grant");
            expect(error.message).toEqual("some message");

            xhr = {
                status: 500,
                responseText: "Something really bad happened",
                getResponseHeader: function() {return "text/html; charset=iso-8859-1"; },
            };

            error = new Api.HttpError({xhr: xhr}, "text status", "error thrown");
            expect(error.status).toEqual(500);
            expect(error.code).toBeUndefined();
            expect(error.description).toBeUndefined();
        });

    });

    describe("HttpRequest", function() {
        let spy, request;

        beforeEach(function() {
            spy = sinon.spy($, 'ajax');
            request = new Api.HttpRequest({});
        });

        afterEach(function() {
            spy.restore();
        });

        it("should be able to set oauth header before executing ajax request", function() {
            request.execute("xyz");
            expect(request.params.headers["OAuth-Token"]).toEqual("xyz");
            expect(spy).toHaveBeenCalled();
            expect(request.xhr).toBeDefined();
        });

        it('should be able to set metadata hash', function() {
            request.execute('something', 'my-metadata-hash');
            expect(request.params.headers['X-Metadata-Hash']).toEqual('my-metadata-hash');
        });

        it('should be able to set userpref hash', function() {
            request.execute('something', 'my-metadata-hash', 'my-userpref-hash');
            expect(request.params.headers['X-Userpref-Hash']).toEqual('my-userpref-hash');
        });
    });

    describe('Hash of requests', function() {

        it('should clean hash of requests on success', function() {

            this.server.respondWith(function(xhr) {
                xhr.respond(200, {'Content-Type': 'application/json'});
            });

            let request = this.api.records('read', 'Accounts', null, null, this.callbacks);

            expect(this.api.getRequest(request.uid)).toBeDefined();

            this.server.respond();

            expect(this.api.getRequest(request.uid)).toBeNull();
        });

        it('should abort request by id', function() {


            let sstub = sinon.stub(this.callbacks, 'success');
            let estub = sinon.stub(this.callbacks, 'error').callsFake(function(err) {
                expect(err).toEqual(jasmine.any(Api.HttpError));
                expect(err.request.aborted).toBeTruthy();
            });
            let cstub = sinon.stub(this.callbacks, 'complete').callsFake(function(xhr) {
                expect(xhr.aborted).toBeTruthy();
            });

            let request = this.api.records('read', 'Accounts', null, null, this.callbacks);

            expect(this.api.getRequest(request.uid)).toBeDefined();

            expect(request.aborted).toBeUndefined();

            this.api.abortRequest(request.uid);

            expect(request.aborted).toBeTruthy();

            sinon.assert.notCalled(sstub);
            sinon.assert.notCalled(estub);
            sinon.assert.calledWith(cstub, request);

            sstub.restore();
            estub.restore();
            cstub.restore();
        });
    });

    describe('File Downloads', function() {
        it('should ping before using the iframe hack', function() {
            let callStub = sinon.stub(this.api, 'call');
            this.api.fileDownload('myfile');
            sinon.assert.calledWith(callStub, 'read', '/rest/v10/ping');
            callStub.restore();
        });
    });

    describe('State properties', function() {
        it('should store and clear state', function() {
            this.api.resetState();
            this.api.setStateProperty('my key', 'my value');
            expect(this.api.getStateProperty('my key')).toEqual('my value');
            this.api.clearStateProperty('my key');
            expect(this.api.getStateProperty('my key')).toBeUndefined();
        });
    });

    describe("Bulk Requests", function() {
        it('should not request if bulk calls are disabled', function() {
            let api = Api.createInstance({disableBulkApi: true});
            api.call('read', '/rest/v10/ping', null, null, {bulk: true});
            let callStub = sinon.stub(api, 'call');
            api.triggerBulkCall();
            expect(callStub.called).toBeFalsy();
            callStub.restore();
        });

        it('should not request if there is no queue', function() {
            // FIXME: we also need to test that we should throw an error
            this.api.clearBulkQueue();
            let callStub = sinon.stub(this.api, 'call');
            this.api.triggerBulkCall();
            expect(callStub.called).toBeFalsy();
            callStub.restore();
        });

        describe('bulk method', function() {
            it('should make a bulk call with the provided arguments', function() {
                let callStub = sinon.stub(this.api, 'call');
                let data = {requests: ['test request']};
                let callbacks = {myCallback: $.noop};
                let options = {async: true};
                this.api.bulk(data, callbacks, options);
                sinon.assert.calledWith(callStub, 'create', '/rest/v10/bulk', data, callbacks, options);
                callStub.restore();
            });
        });

        it("should queue rather than call when bulk is set to an ID", function() {
            var ajaxStub = sinon.spy($, 'ajax');
            this.server.respondWith(function(xhr) {
                xhr.respond(200, {"Content-Type": "application/json"}, JSON.stringify({}));
            });
            this.api.call("read", "/rest/v10/ping", null, null, {bulk:true});
            expect(ajaxStub.called).toBeFalsy();

            ajaxStub.restore();
            this.api.clearBulkQueue();
        });

        it("should queue hit the bulk API endpoint", function() {
            this.api.clearBulkQueue();
            this.server.respondWith(function(xhr) {
                if (xhr.url == "/rest/v10/bulk") {
                    xhr.respond(200, {"Content-Type": "application/json"}, JSON.stringify([{
                        contents: "pong",
                        headers: {},
                        status: 200,
                    }]));
                } else {
                    xhr.respond(404, {"Content-Type": "application/json"}, "");
                }
            });
            var response = "";
            this.api.call("read", "/rest/v10/ping", null, {success:function(o){
                response = o;
            }}, {bulk:true});
            this.api.triggerBulkCall();
            this.server.respond();

            expect(response).toEqual("pong");
        });

        it("should return a valid xhr object", function() {
            this.api.clearBulkQueue();
            this.server.respondWith(function(xhr) {
                if (xhr.url == "/rest/v10/bulk") {
                    xhr.respond(200, {"Content-Type": "application/json"}, JSON.stringify([{
                        contents: "pong",
                        headers: {
                            "Cache-Control": "max-age=0, private",
                            "ETag": "28b71fa23e3bb1239251291fd518610b",
                        },
                        status: 200,
                        status_text: "OK",
                    }]));
                } else {
                    xhr.respond(404, {"Content-Type": "application/json"}, "");
                }
            });
            var response = "",
                eTag = "",
                allHeaders = "",
                complete = false;
            this.api.call("read", "/rest/v10/ping", null, {
                success: function(o, req) {
                    response = o;
                    eTag = req.xhr.getResponseHeader("ETag");
                    allHeaders = req.xhr.getAllResponseHeaders();
                    expect(req.xhr.status).toEqual(200);
                    expect(req.xhr.statusText).toEqual("OK");
                    expect(req.xhr.responseText).toEqual("pong");
                    expect(req.xhr.readyState).toEqual(4);
                },
                complete: function(req) {
                    complete = true;
                    expect(req.status).toEqual("success");
                },
            }, {bulk: true});
            this.api.triggerBulkCall();
            this.server.respond();

            expect(response).toEqual("pong");
            expect(eTag).toEqual("28b71fa23e3bb1239251291fd518610b");
            expect(allHeaders).toEqual("Cache-Control: max-age=0, private\nETag: 28b71fa23e3bb1239251291fd518610b\n");
            expect(complete).toBeTruthy();
        });

        it("should pass errors through to the request error handler", function() {
            this.api.clearBulkQueue();
            var payload = {
                error: "no_method",
                error_message: "Could not find a route with 1 elements",
            };
            this.server.respondWith(function(xhr) {
                if (xhr.url == "/rest/v10/bulk") {
                    xhr.respond(200, {"Content-Type": "application/json"}, JSON.stringify([{
                        contents: payload,
                        headers: {
                            "Cache-Control": "no-store",
                            "Content-Type": "application/json",
                        },
                        status: 404,
                        status_text: "Not Found",
                    }]));
                } else {
                    xhr.respond(500, {"Content-Type": "application/json"}, "");
                }
            });
            var success = false,
                complete = false,
                errorCalled = false;
            this.api.call("read", "/rest/v10/ping", null, {
                success: function(o) {
                    success = true;
                },
                error: function(error) {
                    errorCalled = true;
                    expect(error.code).toEqual("no_method");
                    expect(error.errorThrown).toEqual("Not Found");
                    expect(error.message).toEqual("Could not find a route with 1 elements");
                    expect(error.status).toEqual(404);
                    expect(error.textStatus).toEqual("error");
                    expect(error.payload).toEqual(payload);
                    expect(error.request.xhr.status).toEqual(404);
                    expect(error.request.xhr.responseText).toEqual(JSON.stringify(payload));
                    expect(error.request.xhr.statusText).toEqual("Not Found");
                },
                complete: function(req) {
                    complete = true;
                    expect(req.status).toEqual("error");
                },
            }, {bulk: true});
            this.api.triggerBulkCall();
            this.server.respond();

            expect(success).toBeFalsy();
            expect(errorCalled).toBeTruthy();
            expect(complete).toBeTruthy();
        });
    });

    describe("'call' method for 'read' (GET) requests", function() {
        beforeEach(function() {
            this.api.clearBulkQueue();
            this.server.respondWith(function(xhr) {
                if (xhr.url === "/rest/v10/bulk") {
                    xhr.respond(200, {"Content-Type": "application/json"}, "BULK");
                } else {
                    xhr.respond(200, {"Content-Type": "application/json"}, "NON-BULK");
                }
            });
        });

        it("should not use Bulk API if URI size less than a limit", function() {
            this.api.call("read", "/rest/v10/ping", null, {
                complete: function(req) {
                    expect(req.xhr.responseText).toEqual("NON-BULK");
                },
            });
            this.server.respond();
        });

        it("should use Bulk API if URI size limit (2KB) reached", function() {
            // 2 KB is hardcoded URI size limit
            var veryLongQueryString = (new Array(2048 + 1)).join("1");
            this.api.call("read", "/rest/v10/ping?" + veryLongQueryString, null, {
                complete: function(req) {
                    expect(req.xhr.responseText).toEqual("BULK");
                },
            });
            this.server.respond();
        });
    });
});
